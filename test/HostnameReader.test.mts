/**
 * Pruebas de HostnameReader: el SNI de un ClientHello real de Node, la cabecera Host de HTTP, los primeros bytes en
 * trozos y los mensajes mal formados o maliciosos.
 */
import assert from 'node:assert/strict'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { test } from 'node:test'
import { HostnameReader } from '../src/HostnameReader.mts'

/**
 * Lee el dominio de unos bytes que llegan en varios trozos
 *
 * @param chunks - Los trozos
 * @returns Si están completos y el dominio
 */
function readChunks(...chunks: Buffer[]): { complete: boolean, name: string | null } {
    let reader = new HostnameReader()
    let complete = false
    for (const chunk of chunks) {
        complete = reader.push(chunk)
    }
    return { complete, name: reader.read() }
}

/**
 * Un entero de 2 bytes
 *
 * @param value - El valor
 * @returns Sus bytes
 */
function u16(value: number): Buffer {
    let bytes = Buffer.alloc(2)
    bytes.writeUInt16BE(value)
    return bytes
}

/**
 * Un ClientHello mínimo hecho a mano con un SNI cualquiera
 *
 * @param name - Los bytes del nombre
 * @returns El registro TLS
 */
function craftedHello(name: Buffer): Buffer {
    let sni = Buffer.concat([u16(name.length + 3), Buffer.from([0x00]), u16(name.length), name])
    let extensions = Buffer.concat([u16(0x0000), u16(sni.length), sni])
    let body = Buffer.concat([
        Buffer.from([0x03, 0x03]), Buffer.alloc(32), Buffer.from([0x00]),
        u16(2), Buffer.from([0x13, 0x01]), Buffer.from([0x01, 0x00]),
        u16(extensions.length), extensions,
    ])
    let handshake = Buffer.concat([Buffer.from([0x01, 0x00]), u16(body.length), body])
    return Buffer.concat([Buffer.from([0x16, 0x03, 0x01]), u16(handshake.length), handshake])
}

/**
 * El primer registro TLS que envía Node al abrir una conexión
 *
 * @param servername - El SNI, o undefined para no enviarlo
 * @returns El ClientHello
 */
async function clientHello(servername: string | undefined): Promise<Buffer> {
    let server = net.createServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    let client = tls.connect({ port: (server.address() as net.AddressInfo).port, host: '127.0.0.1', servername })
    client.on('error', () => {})
    let [socket] = await once(server, 'connection') as [net.Socket]
    let reader = new HostnameReader()
    while (true) {
        let [chunk] = await once(socket, 'data') as [Buffer]
        if (reader.push(chunk)) {
            break
        }
    }
    client.destroy()
    socket.destroy()
    server.close()
    return reader.data()
}

/**
 * Una petición HTTP con sus cabeceras
 *
 * @param headers - Las cabeceras, una por línea
 * @param body - El cuerpo
 * @returns Sus bytes
 */
function httpRequest(headers: string[], body = ''): Buffer {
    return Buffer.from(`GET / HTTP/1.1\r\n${headers.map(header => `${header}\r\n`).join('')}\r\n${body}`, 'latin1')
}

test('lee el SNI de un ClientHello real', async () => {
    let hello = await clientHello('Web.Test')
    assert.deepEqual(readChunks(hello), { complete: true, name: 'web.test' })
    assert.equal(readChunks(hello.subarray(0, 50)).complete, false)
})

test('un ClientHello sin SNI no tiene dominio', async () => {
    assert.equal(readChunks(await clientHello(undefined)).name, null)
})

test('lee un ClientHello que llega byte a byte', async () => {
    let hello = await clientHello('web.test')
    let bytes = [...hello].map(byte => Buffer.from([byte]))
    assert.deepEqual(readChunks(...bytes), { complete: true, name: 'web.test' })
})

test('lee la cabecera Host sin el puerto ni el punto final', () => {
    assert.equal(readChunks(httpRequest(['Host: Web.Test:8080'])).name, 'web.test')
    assert.equal(readChunks(httpRequest(['host:web.test.'])).name, 'web.test')
})

test('las cabeceras HTTP están completas al llegar la línea vacía, aunque venga partida', () => {
    assert.equal(readChunks(Buffer.from('GET / HTTP/1.1\r\nHost: web.test\r\n')).complete, false)
    assert.deepEqual(readChunks(Buffer.from('GET / HTTP/1.1\r\nHost: web.test\r'), Buffer.from('\n\r'), Buffer.from('\n')),
        { complete: true, name: 'web.test' })
})

test('el dominio tiene como mucho 253 caracteres', () => {
    let longest = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`
    assert.equal(readChunks(craftedHello(Buffer.from(longest))).name, longest)
    assert.equal(readChunks(craftedHello(Buffer.from(`${longest}e`))).name, null)
})

test('rechaza un SNI con bytes nulos, acentos o códigos de control', () => {
    assert.equal(readChunks(craftedHello(Buffer.from('web.test\0evil.test', 'latin1'))).name, null)
    assert.equal(readChunks(craftedHello(Buffer.from('wéb.test', 'latin1'))).name, null)
    assert.equal(readChunks(craftedHello(Buffer.from('\x1b[31mweb.test', 'latin1'))).name, null)
    assert.equal(readChunks(craftedHello(Buffer.alloc(0))).name, null)
})

test('no se sale del registro con longitudes falsas', () => {
    let hello = craftedHello(Buffer.from('web.test'))
    let nameTooLong = Buffer.from(hello)
    nameTooLong.writeUInt16BE(0xffff, nameTooLong.length - 'web.test'.length - 2)
    let extensionsTooLong = Buffer.from(hello)
    extensionsTooLong.writeUInt16BE(0xffff, 5 + 4 + 2 + 32 + 1 + 4 + 2)
    let sessionTooLong = Buffer.from(hello)
    sessionTooLong[5 + 4 + 2 + 32] = 0xff
    for (const data of [nameTooLong, extensionsTooLong, sessionTooLong]) {
        assert.equal(readChunks(data).name, null)
    }
})

test('un registro que dice medir 64 KB se lee al llegar a MAX_FIRST_BYTES', () => {
    let header = Buffer.from([0x16, 0x03, 0x01, 0xff, 0xff])
    let reader = new HostnameReader()
    assert.equal(reader.push(header), false)
    assert.equal(reader.push(Buffer.alloc(HostnameReader.MAX_FIRST_BYTES - header.length - 1)), false)
    assert.equal(reader.push(Buffer.alloc(1)), true)
    assert.equal(reader.read(), null)
})

test('16 KB en trozos de 1 byte se leen sin bloquear el proceso', () => {
    let reader = new HostnameReader()
    let start = performance.now()
    let complete = false
    for (let i = 0; i < HostnameReader.MAX_FIRST_BYTES; i++) {
        complete = reader.push(Buffer.from('a'))
    }
    assert.equal(complete, true)
    assert.equal(reader.read(), null)
    assert.ok(performance.now() - start < 200, `${performance.now() - start} ms`)
})

test('no lee un Host que va en el cuerpo, en otra cabecera o que no es válido', () => {
    assert.equal(readChunks(httpRequest(['Accept: */*'], 'x\r\nHost: web.test\r\n')).name, null)
    assert.equal(readChunks(httpRequest(['X-Host: web.test'])).name, null)
    assert.equal(readChunks(httpRequest(['Host: web_test'])).name, null)
    assert.equal(readChunks(httpRequest(['Host: web.test evil.test'])).name, null)
    assert.equal(readChunks(httpRequest(['Host: \x1b[31mweb.test'])).name, null)
    assert.equal(readChunks(httpRequest(['Host:    '])).name, null)
    assert.equal(readChunks(httpRequest(['Host: [::1]:80'])).name, null)
    assert.equal(readChunks(Buffer.from('basura')).name, null)
})

test('con dos cabeceras Host se queda con la primera', () => {
    assert.equal(readChunks(httpRequest(['Host: web.test', 'Host: evil.test'])).name, 'web.test')
})

test('no deja colar una cabecera PROXY falsa delante de la petición', () => {
    let proxy = Buffer.from([0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a, 0x21, 0x11, 0x00, 0x0c])
    let spoofed = Buffer.concat([proxy, Buffer.alloc(12), httpRequest(['Host: web.test'])])
    assert.deepEqual(readChunks(spoofed), { complete: true, name: null })
})

test('una cabecera Host llena de espacios no dispara la expresión regular', () => {
    let headers = Array(1000).fill(`Host:${' '.repeat(10)}`)
    let start = performance.now()
    assert.equal(readChunks(httpRequest(headers)).name, null)
    assert.ok(performance.now() - start < 50, `${performance.now() - start} ms`)
})
