/**
 * Lectura del dominio al que va una conexión a partir de sus primeros bytes, sin descifrar nada: el SNI del
 * ClientHello si es TLS, o la cabecera Host si es HTTP. Acumula los bytes según llegan, copiando cada trozo una sola
 * vez, hasta que están completos o se llega a MAX_FIRST_BYTES.
 */

/** Acumula los primeros bytes de una conexión TLS o HTTP y lee su dominio. */
export class HostnameReader {
    /** Lo máximo que se espera a recibir antes de saber el dominio, en bytes. */
    static readonly MAX_FIRST_BYTES = 16 * 1024
    /** La forma de un dominio válido, en minúsculas. */
    static readonly VALID_NAME = /^[a-z0-9.-]{1,253}$/

    /** Los trozos recibidos. */
    private readonly chunks: Buffer[] = []
    /** Los bytes recibidos. */
    private received = 0
    /** Dónde acaba el registro TLS, cuando ya se sabe. */
    private recordEnd: number | undefined
    /** Los últimos bytes de HTTP, para encontrar el final de las cabeceras entre dos trozos. */
    private tail = Buffer.alloc(0)

    /**
     * Los bytes recibidos
     *
     * @returns Cuántos son
     */
    get size(): number {
        return this.received
    }

    /**
     * Añade un trozo de los primeros bytes
     *
     * @param chunk - El trozo
     * @returns Si ya se puede leer el dominio: el registro TLS o las cabeceras HTTP están enteros, o se ha llegado a
     * MAX_FIRST_BYTES
     */
    push(chunk: Buffer): boolean {
        this.chunks.push(chunk)
        this.received += chunk.length
        let complete: boolean
        if (this.chunks[0]![0] === 0x16) {
            if (this.recordEnd === undefined && this.received >= 5) {
                this.recordEnd = 5 + this.data().readUInt16BE(3)
            }
            complete = this.recordEnd !== undefined && this.received >= this.recordEnd
        } else {
            let window = Buffer.concat([this.tail, chunk])
            complete = window.includes('\r\n\r\n')
            this.tail = Buffer.from(window.subarray(-3))
        }
        return complete || this.received >= HostnameReader.MAX_FIRST_BYTES
    }

    /**
     * Los bytes recibidos, en un solo Buffer
     *
     * @returns Los bytes
     */
    data(): Buffer {
        if (this.chunks.length > 1) {
            this.chunks.splice(0, this.chunks.length, Buffer.concat(this.chunks, this.received))
        }
        return this.chunks[0] ?? Buffer.alloc(0)
    }

    /**
     * El dominio al que va la conexión, en minúsculas y sin punto final
     *
     * @returns El dominio, o null si no se puede leer o no es válido
     */
    read(): string | null {
        let data = this.data()
        let name = data[0] === 0x16 ? HostnameReader.readSni(data) : HostnameReader.readHost(data)
        if (name === null) {
            return null
        }
        name = name.toLowerCase().replace(/\.$/, '')
        return HostnameReader.VALID_NAME.test(name) ? name : null
    }

    /**
     * El nombre de la extensión server_name (SNI) de un ClientHello de TLS
     *
     * @param data - Los bytes del registro TLS
     * @returns El nombre, o null si no lo lleva o el registro está mal formado
     */
    private static readSni(data: Buffer): string | null {
        try {
            // Comprueba que el handshake es un ClientHello
            if (data[5] !== 0x01) {
                return null
            }
            // cabecera del registro (5), tipo y longitud del handshake (4), versión (2) y random (32)
            let offset = 43
            offset += 1 + data.readUInt8(offset)
            offset += 2 + data.readUInt16BE(offset)
            offset += 1 + data.readUInt8(offset)
            let end = offset + 2 + data.readUInt16BE(offset)
            offset += 2
            if (end > data.length) {
                return null
            }

            while (offset + 4 <= end) {
                let type = data.readUInt16BE(offset)
                let length = data.readUInt16BE(offset + 2)
                offset += 4
                if (type === 0x0000) {
                    // lista de nombres (2), tipo de nombre (1) y longitud (2)
                    if (data[offset + 2] !== 0x00) {
                        return null
                    }
                    let nameLength = data.readUInt16BE(offset + 3)
                    if (offset + 5 + nameLength > data.length) {
                        return null
                    }
                    return data.toString('latin1', offset + 5, offset + 5 + nameLength)
                }
                offset += length
            }
            return null
        } catch {
            return null
        }
    }

    /**
     * El nombre de la cabecera Host de una petición HTTP (solo en sus cabeceras), sin el puerto
     *
     * @param data - Los bytes de la petición
     * @returns El nombre, o null si no la lleva
     */
    private static readHost(data: Buffer): string | null {
        let end = data.indexOf('\r\n\r\n')
        let headers = data.toString('latin1', 0, end === -1 ? data.length : end + 2)
        let match = /\r\nhost:[ \t]*([^\r\n:]+)/i.exec(headers)
        return match ? match[1]!.trim() : null
    }
}
