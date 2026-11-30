/**
 * Utilidades de las IP: la forma sin prefijo de las IPv4 dentro de IPv6, sus bytes y el grupo que se usa en los
 * límites (la IPv4 entera o el /64 de una IPv6).
 */
import net from 'net'

/** Convierte y agrupa las IP. */
export class IpAddress {
    /**
     * Una IP sin el prefijo de las IPv4 dentro de IPv6 ("::ffff:1.2.3.4" → "1.2.3.4")
     *
     * @param address - La IP
     * @returns La IPv4 si lleva el prefijo, o la IP tal cual
     */
    static plain(address: string): string {
        let mapped = address.startsWith('::ffff:') ? address.slice(7) : ''
        return net.isIPv4(mapped) ? mapped : address
    }

    /**
     * Los bytes de una IP: 4 si es IPv4 y 16 si es IPv6 (también con una IPv4 al final, como "64:ff9b::1.2.3.4")
     *
     * @param address - La IP, con o sin zona ("fe80::1%eth0")
     * @returns Sus bytes, o 16 ceros si no es una IP
     */
    static bytes(address: string): Buffer {
        address = address.split('%')[0]!
        if (net.isIPv4(address)) {
            return Buffer.from(address.split('.').map(Number))
        }
        if (!net.isIPv6(address)) {
            return Buffer.alloc(16)
        }
        let last = address.lastIndexOf(':')
        if (address.includes('.', last)) {
            let ipv4 = IpAddress.bytes(address.slice(last + 1))
            address = `${address.slice(0, last + 1)}${ipv4.readUInt16BE(0).toString(16)}:${ipv4.readUInt16BE(2).toString(16)}`
        }
        let [head = '', tail = ''] = address.split('::')
        let left = head === '' ? [] : head.split(':')
        let right = tail === '' ? [] : tail.split(':')
        let groups = address.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left
        let bytes = Buffer.alloc(16)
        groups.forEach((group, index) => bytes.writeUInt16BE(parseInt(group, 16), index * 2))
        return bytes
    }

    /**
     * El grupo de una IP para los límites: la IPv4 entera o el /64 de una IPv6
     *
     * @param address - La IP
     * @returns La IPv4, o los 8 primeros bytes de la IPv6 en hexadecimal seguidos de "/64"
     */
    static group(address: string): string {
        let ip = IpAddress.plain(address)
        return net.isIPv6(ip) ? `${IpAddress.bytes(ip).subarray(0, 8).toString('hex')}/64` : ip
    }
}
