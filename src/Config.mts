/**
 * Configuración del puente, leída de las variables de entorno.
 *
 * Variables de entorno:
 * - ROUTES: "dominio=destino" separados por comas (p. ej. "ejemplo.com=web1,otro.com=192.168.1.20"). Cada
 *   dominio incluye su www.
 * - PORTS: los puertos en los que escucha, separados por comas (por defecto "80,443").
 * - LISTEN_ADDRESS: la IP en la que escucha (por defecto, todas).
 * - PROXY_PROTOCOL: "true" para enviar la cabecera PROXY v2 a los destinos (por defecto "false").
 * - MAX_CONNECTIONS: las conexiones abiertas a la vez como mucho (por defecto 10000).
 * - MAX_CONNECTIONS_PER_IP: las conexiones abiertas a la vez de una misma IP (o /64 de IPv6) como mucho (por
 *   defecto 300).
 * - RATE_PER_IP: las conexiones nuevas de una misma IP cada 10 segundos como mucho (por defecto 1000).
 * - STRIKES_TO_BAN: las faltas en 10 minutos que bloquean a una IP (por defecto 50).
 * - BAN_SECONDS: lo que dura un bloqueo, en segundos (por defecto 900).
 * - ALLOWED_IPS: las IP (o IPv6 de un /64) a las que no se aplican los límites ni los bloqueos, separadas por comas.
 */
import net from 'net'
import { HostnameReader } from './HostnameReader.mts'
import { IpAddress } from './IpAddress.mts'

/** La configuración del puente. */
export class Config {
    /** Cada dominio (sin www.) con su destino. */
    readonly routes: Map<string, string>
    /** Los puertos en los que escucha. */
    readonly ports: number[]
    /** La IP en la que escucha, o undefined para todas. */
    readonly listenAddress: string | undefined
    /** Si envía la cabecera PROXY v2 a los destinos. */
    readonly proxyProtocol: boolean
    /** Las conexiones abiertas a la vez como mucho. */
    readonly maxConnections: number
    /** Las conexiones abiertas a la vez de una misma IP como mucho. */
    readonly maxConnectionsPerIp: number
    /** Las conexiones nuevas de una misma IP por ventana como mucho. */
    readonly ratePerIp: number
    /** Las faltas por ventana que bloquean a una IP. */
    readonly strikesToBan: number
    /** Lo que dura un bloqueo, en milisegundos. */
    readonly banMs: number
    /** El grupo de las IP a las que no se aplican los límites ni los bloqueos. */
    readonly allowedIps: Set<string>

    /**
     * Lee la configuración de las variables de entorno
     *
     * @param env - Las variables de entorno
     * @throws Error si alguna variable no es válida
     */
    constructor(env: NodeJS.ProcessEnv = process.env) {
        this.routes = Config.readRoutes(env.ROUTES)
        this.ports = Config.readPorts(env.PORTS)
        this.listenAddress = Config.readAddress(env.LISTEN_ADDRESS)
        this.proxyProtocol = env.PROXY_PROTOCOL === 'true'
        this.maxConnections = Config.readInt('MAX_CONNECTIONS', env.MAX_CONNECTIONS, 10000)
        this.maxConnectionsPerIp = Config.readInt('MAX_CONNECTIONS_PER_IP', env.MAX_CONNECTIONS_PER_IP, 300)
        this.ratePerIp = Config.readInt('RATE_PER_IP', env.RATE_PER_IP, 1000)
        this.strikesToBan = Config.readInt('STRIKES_TO_BAN', env.STRIKES_TO_BAN, 50)
        this.banMs = Config.readInt('BAN_SECONDS', env.BAN_SECONDS, 900) * 1000
        this.allowedIps = Config.readAllowed(env.ALLOWED_IPS)
    }

    /**
     * El destino de un dominio, con o sin www.
     *
     * @param hostname - El dominio
     * @returns El destino, o undefined si no tiene ruta
     */
    target(hostname: string): string | undefined {
        return this.routes.get(Config.withoutWww(hostname))
    }

    /**
     * Un dominio sin el www. del principio
     *
     * @param hostname - El dominio
     * @returns El dominio sin www.
     */
    private static withoutWww(hostname: string): string {
        return hostname.replace(/^www\./, '')
    }

    /**
     * Un entero positivo
     *
     * @param name - El nombre de la variable
     * @param value - Su valor
     * @param fallback - El valor si no está
     * @returns El entero
     * @throws Error si no es un entero positivo
     */
    private static readInt(name: string, value: string | undefined, fallback: number): number {
        if (value === undefined || value.trim() === '') {
            return fallback
        }
        let number = Number(value)
        if (!/^\s*\d+\s*$/.test(value) || !Number.isSafeInteger(number) || number < 1) {
            throw new Error(`${name}: valor inválido "${value}", se espera un entero positivo`)
        }
        return number
    }

    /**
     * Las rutas de ROUTES
     *
     * @param value - Su valor
     * @returns Cada dominio (sin www.) con su destino
     * @throws Error si no hay rutas o alguna está mal formada
     */
    private static readRoutes(value: string | undefined): Map<string, string> {
        let routes = new Map<string, string>()
        for (const entry of (value ?? '').split(',')) {
            if (entry.trim() === '') {
                continue
            }
            let parts = entry.split('=').map(part => part.trim().toLowerCase())
            let [domain = '', target = ''] = parts
            if (parts.length !== 2 || !HostnameReader.VALID_NAME.test(domain) || target === '') {
                throw new Error(`ROUTES: entrada mal formada "${entry}", se espera "dominio=destino"`)
            }
            routes.set(Config.withoutWww(domain), target)
        }
        if (routes.size === 0) {
            throw new Error('ROUTES: no hay ninguna ruta')
        }
        return routes
    }

    /**
     * Los puertos de PORTS
     *
     * @param value - Su valor
     * @returns Los puertos
     * @throws Error si algún puerto no es válido
     */
    private static readPorts(value: string | undefined): number[] {
        return (value ?? '80,443').split(',').map((part) => {
            let port = Number(part.trim())
            if (!/^\s*\d+\s*$/.test(part) || port < 1 || port > 65535) {
                throw new Error(`PORTS: puerto inválido "${part}"`)
            }
            return port
        })
    }

    /**
     * La IP de LISTEN_ADDRESS
     *
     * @param value - Su valor
     * @returns La IP, o undefined si no está
     * @throws Error si no es una IP
     */
    private static readAddress(value: string | undefined): string | undefined {
        let address = (value ?? '').trim()
        if (address === '') {
            return undefined
        }
        if (net.isIP(address) === 0) {
            throw new Error(`LISTEN_ADDRESS: IP inválida "${address}"`)
        }
        return address
    }

    /**
     * Las IP de ALLOWED_IPS
     *
     * @param value - Su valor
     * @returns El grupo de cada IP
     * @throws Error si alguna IP no es válida
     */
    private static readAllowed(value: string | undefined): Set<string> {
        let allowed = new Set<string>()
        for (const entry of (value ?? '').split(',')) {
            let ip = entry.trim()
            if (ip === '') {
                continue
            }
            if (net.isIP(ip) === 0) {
                throw new Error(`ALLOWED_IPS: IP inválida "${ip}"`)
            }
            allowed.add(IpAddress.group(ip))
        }
        return allowed
    }
}
