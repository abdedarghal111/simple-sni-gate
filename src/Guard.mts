/**
 * Protección contra abusos por IP (o /64 de IPv6): limita las conexiones nuevas por ventana de tiempo, apunta una
 * falta por cada abuso (conexiones rechazadas, dominios desconocidos o mal formados, conexiones que empiezan a enviar
 * datos pero no dicen su dominio a tiempo) y bloquea durante un tiempo a la IP que acumula demasiadas. Escribe en el
 * registro cada falta y cada bloqueo.
 */
import { Config } from './Config.mts'

/** Un contador dentro de una ventana de tiempo. */
interface Counter {
    /** La cuenta dentro de la ventana. */
    count: number
    /** El inicio de la ventana, en milisegundos. */
    start: number
}

/** Limita las conexiones nuevas de cada IP, apunta sus faltas y bloquea a las que acumulan demasiadas. */
export class Guard {
    /** La ventana de las conexiones nuevas por IP, en milisegundos. */
    static readonly RATE_WINDOW_MS = 10 * 1000
    /** La ventana de las faltas por IP, en milisegundos. */
    static readonly STRIKES_WINDOW_MS = 10 * 60 * 1000
    /** Las IP distintas que se siguen como mucho en cada contador. */
    static readonly MAX_TRACKED_IPS = 100000

    /** La configuración. */
    private readonly config: Config
    /** Las conexiones nuevas de cada IP. */
    private readonly rates = new Map<string, Counter>()
    /** Las faltas de cada IP. */
    private readonly strikes = new Map<string, Counter>()
    /** Hasta cuándo está bloqueada cada IP. */
    private readonly bans = new Map<string, number>()

    /**
     * Crea la protección con los límites de la configuración
     *
     * @param config - La configuración
     */
    constructor(config: Config) {
        this.config = config
    }

    /**
     * Si una IP está en la lista de permitidas
     *
     * @param ip - El grupo de la IP
     * @returns Si está exenta de los límites y los bloqueos
     */
    isExempt(ip: string): boolean {
        return this.config.allowedIps.has(ip)
    }

    /**
     * Cuenta una conexión nueva de una IP y dice si se admite: no está bloqueada y no supera su límite de conexiones
     * nuevas. Pasarse del límite cuenta como falta.
     *
     * @param ip - El grupo de la IP
     * @param now - El momento actual, en milisegundos
     * @returns Si se admite
     */
    admit(ip: string, now = Date.now()): boolean {
        if (this.isExempt(ip)) {
            return true
        }
        let until = this.bans.get(ip)
        if (until !== undefined) {
            if (now < until) {
                return false
            }
            this.bans.delete(ip)
        }
        if (this.increment(this.rates, ip, Guard.RATE_WINDOW_MS, now) > this.config.ratePerIp) {
            this.strike(ip, 'demasiadas conexiones nuevas', now)
            return false
        }
        return true
    }

    /**
     * Apunta una falta a una IP y la bloquea si llega a strikesToBan
     *
     * @param ip - El grupo de la IP
     * @param reason - El motivo
     * @param now - El momento actual, en milisegundos
     */
    strike(ip: string, reason: string, now = Date.now()) {
        if (this.isExempt(ip) || this.bans.has(ip)) {
            return
        }
        let count = this.increment(this.strikes, ip, Guard.STRIKES_WINDOW_MS, now)
        console.warn(`Falta ${count}/${this.config.strikesToBan} de ${ip}: ${reason}`)
        if (count >= this.config.strikesToBan && this.bans.size < Guard.MAX_TRACKED_IPS) {
            this.strikes.delete(ip)
            this.bans.set(ip, now + this.config.banMs)
            console.warn(`Bloqueada ${ip} durante ${this.config.banMs / 1000} s`)
        }
    }

    /**
     * Borra los contadores y los bloqueos que ya han caducado
     *
     * @param now - El momento actual, en milisegundos
     */
    sweep(now = Date.now()) {
        for (const [counters, windowMs] of [[this.rates, Guard.RATE_WINDOW_MS], [this.strikes, Guard.STRIKES_WINDOW_MS]] as const) {
            for (const [ip, counter] of counters) {
                if (now - counter.start >= windowMs) {
                    counters.delete(ip)
                }
            }
        }
        for (const [ip, until] of this.bans) {
            if (now >= until) {
                this.bans.delete(ip)
            }
        }
    }

    /**
     * Suma uno al contador de una IP, empezando de cero si su ventana ha pasado
     *
     * @param counters - Los contadores
     * @param ip - El grupo de la IP
     * @param windowMs - La ventana, en milisegundos
     * @param now - El momento actual, en milisegundos
     * @returns La cuenta dentro de la ventana
     */
    private increment(counters: Map<string, Counter>, ip: string, windowMs: number, now: number): number {
        let counter = counters.get(ip)
        if (counter === undefined || now - counter.start >= windowMs) {
            if (counter === undefined && counters.size >= Guard.MAX_TRACKED_IPS) {
                return 1
            }
            counter = { count: 0, start: now }
            counters.set(ip, counter)
        }
        counter.count++
        return counter.count
    }
}
