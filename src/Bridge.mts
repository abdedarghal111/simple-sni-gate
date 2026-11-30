/**
 * El puente: escucha en los puertos de la configuración y pasa cada conexión, sin descifrarla ni cambiarla, a la
 * máquina de su dominio, en el mismo puerto por el que ha llegado. Con proxyProtocol, antes de los datos envía la
 * cabecera PROXY v2 con la IP del visitante. Limita las conexiones abiertas por IP y deja en manos de Guard los
 * límites de conexiones nuevas y los bloqueos. Escribe en el registro los errores de los puertos y de los destinos.
 */
import net from 'net'
import { once } from 'events'
import { Config } from './Config.mts'
import { Guard } from './Guard.mts'
import { HostnameReader } from './HostnameReader.mts'
import { IpAddress } from './IpAddress.mts'
import { ProxyProtocol } from './ProxyProtocol.mts'

/** Recibe las conexiones, lee su dominio y las une con su destino. */
export class Bridge {
    /** Lo máximo que se espera a los primeros bytes de una conexión, en milisegundos. */
    static readonly FIRST_BYTES_TIMEOUT_MS = 10 * 1000
    /** Lo máximo que se espera a conectar con el destino, en milisegundos. */
    static readonly CONNECT_TIMEOUT_MS = 5 * 1000
    /** Lo máximo que puede estar una conexión sin tráfico, en milisegundos. */
    static readonly IDLE_TIMEOUT_MS = 5 * 60 * 1000
    /** Cada cuánto se comprueba con keepalive que sigue viva una conexión sin tráfico, en milisegundos. */
    static readonly KEEPALIVE_MS = 60 * 1000
    /** Lo máximo que se espera a las conexiones abiertas al apagar, en milisegundos. */
    static readonly SHUTDOWN_TIMEOUT_MS = 8 * 1000
    /** Cada cuánto se borran los contadores caducados de Guard, en milisegundos. */
    static readonly SWEEP_MS = 60 * 1000

    /** La configuración. */
    private readonly config: Config
    /** La protección contra abusos. */
    private readonly guard: Guard
    /** Las conexiones entrantes abiertas. */
    private readonly connections = new Set<net.Socket>()
    /** Las conexiones entrantes abiertas de cada IP. */
    private readonly connectionsPerIp = new Map<string, number>()
    /** Los servidores, uno por puerto. */
    private readonly servers: net.Server[] = []
    /** El temporizador que borra los contadores caducados. */
    private sweeper: NodeJS.Timeout | undefined

    /**
     * Crea el puente con la configuración
     *
     * @param config - La configuración
     */
    constructor(config: Config) {
        this.config = config
        this.guard = new Guard(config)
    }

    /**
     * Empieza a escuchar en todos los puertos, programa la limpieza de los contadores y escribe la configuración en el
     * registro
     *
     * @throws Error si no puede escuchar en algún puerto
     */
    async start(): Promise<void> {
        for (const port of this.config.ports) {
            let server = net.createServer({ allowHalfOpen: true }, client => this.handle(client, port))
            server.on('error', error => console.error(`Puerto ${port}: ${error.message}`))
            this.servers.push(server)
            server.listen(port, this.config.listenAddress)
            await once(server, 'listening')
            console.log(`Escuchando en el puerto ${port}`)
        }
        this.sweeper = setInterval(() => this.guard.sweep(), Bridge.SWEEP_MS).unref()

        let config = this.config
        console.log(`Rutas: ${[...config.routes].map(([domain, target]) => `${domain} → ${target}`).join(', ')}`)
        console.log(`PROXY protocol: ${config.proxyProtocol ? 'sí' : 'no'}; límites: ${config.maxConnections} conexiones, `
            + `${config.maxConnectionsPerIp} por IP, ${config.ratePerIp} nuevas por IP cada ${Guard.RATE_WINDOW_MS / 1000} s; `
            + `bloqueo de ${config.banMs / 1000} s con ${config.strikesToBan} faltas en ${Guard.STRIKES_WINDOW_MS / 60000} min`)
    }

    /**
     * Deja de aceptar conexiones y espera a que se cierren las abiertas, como mucho SHUTDOWN_TIMEOUT_MS
     */
    async shutdown(): Promise<void> {
        console.log(`Apagando, con ${this.connections.size} conexiones abiertas`)
        clearInterval(this.sweeper)
        for (const server of this.servers) {
            server.close()
        }
        let closed = [...this.connections].map(client => new Promise(resolve => client.once('close', resolve)))
        let timer: NodeJS.Timeout | undefined
        await Promise.race([Promise.all(closed), new Promise((resolve) => {
            timer = setTimeout(resolve, Bridge.SHUTDOWN_TIMEOUT_MS)
        })])
        clearTimeout(timer)
        console.log(`Apagado, con ${this.connections.size} conexiones sin cerrar`)
    }

    /**
     * Atiende una conexión: comprueba los límites, lee su dominio y la une con su destino
     *
     * @param client - La conexión entrante
     * @param port - El puerto por el que ha llegado
     */
    private handle(client: net.Socket, port: number) {
        client.on('error', () => {})
        if (client.remoteAddress === undefined) {
            client.destroy()
            return
        }
        let ip = IpAddress.group(client.remoteAddress)
        if (!this.guard.admit(ip)) {
            client.destroy()
            return
        }
        if (!this.track(client, ip)) {
            this.guard.strike(ip, 'demasiadas conexiones abiertas')
            client.destroy()
            return
        }

        let chunks: Buffer[] = []
        let length = 0
        // Cierra la conexión y apunta una falta solo si ha enviado datos
        let reject = (reason: string) => {
            if (length > 0) {
                this.guard.strike(ip, reason)
            }
            client.destroy()
        }
        let timer = setTimeout(() => reject('no dice su dominio a tiempo'), Bridge.FIRST_BYTES_TIMEOUT_MS)
        let onEnd = () => reject('cierra sin decir su dominio')
        client.once('close', () => clearTimeout(timer))
        client.once('end', onEnd)

        let onData = (chunk: Buffer) => {
            chunks.push(chunk)
            length += chunk.length
            let received = chunks.length === 1 ? chunk : Buffer.concat(chunks, length)
            if (!HostnameReader.isComplete(received) && length < HostnameReader.MAX_FIRST_BYTES) {
                return
            }
            client.off('data', onData)
            client.off('end', onEnd)
            client.pause()
            clearTimeout(timer)

            let hostname = HostnameReader.read(received)
            let target = hostname === null ? undefined : this.config.target(hostname)
            if (hostname === null || target === undefined) {
                reject(hostname === null ? 'sin dominio o mal formado' : `dominio desconocido ${hostname}`)
                return
            }
            this.connect(client, received, hostname, target, port)
        }
        client.on('data', onData)
    }

    /**
     * Apunta una conexión hasta que se cierra si no supera los límites de conexiones abiertas
     *
     * @param client - La conexión entrante
     * @param ip - El grupo de su IP
     * @returns Si se admite
     */
    private track(client: net.Socket, ip: string): boolean {
        let perIpLimit = this.guard.isExempt(ip) ? Infinity : this.config.maxConnectionsPerIp
        if (this.connections.size >= this.config.maxConnections || (this.connectionsPerIp.get(ip) ?? 0) >= perIpLimit) {
            return false
        }
        this.connections.add(client)
        this.connectionsPerIp.set(ip, (this.connectionsPerIp.get(ip) ?? 0) + 1)
        client.once('close', () => {
            this.connections.delete(client)
            let count = this.connectionsPerIp.get(ip)! - 1
            if (count === 0) {
                this.connectionsPerIp.delete(ip)
            } else {
                this.connectionsPerIp.set(ip, count)
            }
        })
        return true
    }

    /**
     * Une una conexión con su destino: le envía la cabecera PROXY (si toca) y los primeros bytes, y después pasa todo
     * en los dos sentidos
     *
     * @param client - La conexión entrante, en pausa
     * @param received - Los primeros bytes recibidos
     * @param hostname - Su dominio
     * @param target - Su destino
     * @param port - El puerto por el que ha llegado
     */
    private connect(client: net.Socket, received: Buffer, hostname: string, target: string, port: number) {
        let upstream = net.connect({
            port,
            host: target,
            allowHalfOpen: true,
            noDelay: true,
            keepAlive: true,
            keepAliveInitialDelay: Bridge.KEEPALIVE_MS,
        })
        upstream.setTimeout(Bridge.CONNECT_TIMEOUT_MS, () => upstream.destroy(new Error('sin respuesta al conectar')))

        upstream.on('connect', () => {
            upstream.setTimeout(0)
            client.setNoDelay(true)
            client.setKeepAlive(true, Bridge.KEEPALIVE_MS)
            client.setTimeout(Bridge.IDLE_TIMEOUT_MS, () => client.destroy())
            if (this.config.proxyProtocol) {
                upstream.write(ProxyProtocol.header(
                    { address: client.remoteAddress ?? '', port: client.remotePort ?? 0 },
                    { address: client.localAddress ?? '', port: client.localPort ?? 0 },
                ))
            }
            upstream.write(received)
            client.pipe(upstream)
            upstream.pipe(client)
        })
        upstream.on('error', (error) => {
            console.error(`Error con ${hostname} → ${target}:${port}: ${error.message}`)
            client.resetAndDestroy()
        })
        client.on('close', () => upstream.destroy())
    }
}
