/**
 * Cabecera del PROXY protocol v2 (https://www.haproxy.org/download/2.9/doc/proxy-protocol.txt): unos bytes que van
 * antes de los datos de la conexión con la IP y el puerto del visitante y los de destino.
 */
import net from 'net'
import { IpAddress } from './IpAddress.mts'

/** Construye la cabecera PROXY v2 de una conexión. */
export class ProxyProtocol {
    /** La firma con la que empieza toda cabecera v2. */
    static readonly SIGNATURE = Buffer.from([0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a])

    /**
     * La cabecera PROXY v2 de una conexión TCP
     *
     * @param source - La IP y el puerto del visitante
     * @param destination - La IP y el puerto por los que ha llegado
     * @returns La cabecera, o la de tipo LOCAL (sin direcciones) si la IP del visitante no es válida
     */
    static header(source: { address: string, port: number }, destination: { address: string, port: number }): Buffer {
        let from = IpAddress.plain(source.address)
        let to = IpAddress.plain(destination.address)
        let family = net.isIP(from)
        if (family === 0) {
            return Buffer.concat([ProxyProtocol.SIGNATURE, Buffer.from([0x20, 0x00, 0x00, 0x00])])
        }
        if (net.isIP(to) !== family) {
            to = family === 4 ? '0.0.0.0' : '::'
        }

        let addresses = Buffer.concat([IpAddress.bytes(from), IpAddress.bytes(to), Buffer.alloc(4)])
        addresses.writeUInt16BE(source.port, addresses.length - 4)
        addresses.writeUInt16BE(destination.port, addresses.length - 2)
        // versión 2 y comando PROXY; TCP sobre IPv4 (0x11) o IPv6 (0x21); longitud de las direcciones
        let head = Buffer.from([0x21, family === 4 ? 0x11 : 0x21, 0x00, 0x00])
        head.writeUInt16BE(addresses.length, 2)
        return Buffer.concat([ProxyProtocol.SIGNATURE, head, addresses])
    }
}
