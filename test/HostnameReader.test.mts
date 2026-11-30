/**
 * Pruebas de HostnameReader: el SNI de un ClientHello real de Node y la cabecera Host de HTTP.
 */
import assert from 'node:assert/strict'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { test } from 'node:test'
import { HostnameReader } from '../src/HostnameReader.mts'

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
    let data = Buffer.alloc(0)
    while (!HostnameReader.isComplete(data)) {
        let [chunk] = await once(socket, 'data') as [Buffer]
        data = Buffer.concat([data, chunk])
    }
    client.destroy()
    socket.destroy()
    server.close()
    return data
}

/**
 * Una petición HTTP con sus cabeceras
 *
 * @param headers - Las cabeceras, una por línea
 * @param body - El cuerpo
 * @returns Sus bytes
 */
function httpRequest(headers: string[], body = ''): Buffer {
    return Buffer.from(`GET / HTTP/1.1\r\n${headers.map(header => `${header}\r\n`).join('')}\r\n${body}`)
}

test('lee el SNI de un ClientHello', async () => {
    let hello = await clientHello('Web.Test')
    assert.equal(HostnameReader.isComplete(hello), true)
    assert.equal(HostnameReader.isComplete(hello.subarray(0, 50)), false)
    assert.equal(HostnameReader.read(hello), 'web.test')
})

test('un ClientHello sin SNI no tiene dominio', async () => {
    assert.equal(HostnameReader.read(await clientHello(undefined)), null)
})

test('un registro TLS mal formado no tiene dominio', () => {
    assert.equal(HostnameReader.read(Buffer.from([0x16, 0x03, 0x01, 0x00, 0x05, 0x01, 0xff, 0xff, 0xff, 0xff])), null)
})

test('lee la cabecera Host sin el puerto ni el punto final', () => {
    assert.equal(HostnameReader.read(httpRequest(['Host: Web.Test:8080'])), 'web.test')
    assert.equal(HostnameReader.read(httpRequest(['host:web.test.'])), 'web.test')
})

test('las cabeceras HTTP están completas al llegar la línea vacía', () => {
    assert.equal(HostnameReader.isComplete(Buffer.from('GET / HTTP/1.1\r\nHost: web.test\r\n')), false)
    assert.equal(HostnameReader.isComplete(httpRequest(['Host: web.test'])), true)
})

test('no lee un Host que va en el cuerpo ni un nombre no válido', () => {
    assert.equal(HostnameReader.read(httpRequest(['Accept: */*'], 'x\r\nHost: web.test\r\n')), null)
    assert.equal(HostnameReader.read(httpRequest(['Host: web_test'])), null)
    assert.equal(HostnameReader.read(Buffer.from('basura')), null)
})
