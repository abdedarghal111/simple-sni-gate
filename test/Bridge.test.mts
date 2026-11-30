/**
 * Pruebas del puente de punta a punta en la máquina local: el puente escucha en 127.0.0.1 y la web de prueba en
 * 127.0.0.2, las dos en el mismo puerto; caida.test apunta a 127.0.0.3, donde no escucha nadie.
 */
import assert from 'node:assert/strict'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { mock, test, type TestContext } from 'node:test'
import { Bridge } from '../src/Bridge.mts'
import { Config } from '../src/Config.mts'
import { HostnameReader } from '../src/HostnameReader.mts'

mock.method(console, 'log', () => {})
let warnings = mock.method(console, 'warn', () => {})
let errors = mock.method(console, 'error', () => {})

/**
 * Arranca la web de prueba y el puente, y los apaga al terminar la prueba. La web guarda lo que recibe en cada
 * conexión (emite "received" al cerrarse) y responde a cada petición HTTP con "web" y la IP de la cabecera PROXY.
 *
 * @param t - La prueba
 * @param env - Las variables de entorno que se añaden a las de la prueba
 * @returns La web, el puente y su puerto
 */
async function setup(t: TestContext, env: NodeJS.ProcessEnv = {}) {
    let web = net.createServer((socket) => {
        let data = Buffer.alloc(0)
        socket.on('data', (chunk: Buffer) => {
            data = Buffer.concat([data, chunk])
            if (data.includes('\r\n\r\n')) {
                socket.end(`web ${[...data.subarray(16, 20)].join('.')}`)
            }
        })
        socket.on('error', () => {})
        socket.on('close', () => web.emit('received', data))
    })
    web.listen(0, '127.0.0.2')
    await once(web, 'listening')
    let port = (web.address() as net.AddressInfo).port

    let bridge = new Bridge(new Config({
        ROUTES: 'web.test=127.0.0.2,caida.test=127.0.0.3',
        PORTS: String(port),
        LISTEN_ADDRESS: '127.0.0.1',
        PROXY_PROTOCOL: 'true',
        ...env,
    }))
    await bridge.start()
    t.after(async () => {
        await bridge.shutdown()
        web.close()
    })
    return { web, bridge, port }
}

/**
 * Envía una petición HTTP al puente, cierra su lado y espera a que se cierre la conexión
 *
 * @param port - El puerto del puente
 * @param host - La cabecera Host
 * @returns Lo que ha respondido, vacío si no responde
 */
async function request(port: number, host: string): Promise<string> {
    let socket = net.connect(port, '127.0.0.1', () => socket.end(`GET / HTTP/1.1\r\nHost: ${host}\r\n\r\n`))
    let response = ''
    socket.on('data', chunk => response += chunk)
    socket.on('error', () => {})
    await new Promise(resolve => socket.on('close', resolve))
    return response
}

/**
 * Abre conexiones al puente sin enviar nada
 *
 * @param port - El puerto del puente
 * @param count - Cuántas
 * @returns Las conexiones
 */
async function openIdle(port: number, count: number): Promise<net.Socket[]> {
    let sockets: net.Socket[] = []
    for (let i = 0; i < count; i++) {
        let socket = net.connect(port, '127.0.0.1')
        socket.on('error', () => {})
        await once(socket, 'connect')
        sockets.push(socket)
    }
    await sleep(100)
    return sockets
}

test('pasa HTTP a la web de su dominio con la IP del visitante, también con www. y con el cliente ya cerrado', async (t) => {
    let { port } = await setup(t)
    assert.equal(await request(port, 'web.test'), 'web 127.0.0.1')
    assert.equal(await request(port, 'WWW.web.test:8080'), 'web 127.0.0.1')
})

test('pasa TLS sin descifrarlo, con la cabecera PROXY delante', async (t) => {
    let { web, port } = await setup(t)
    let client = tls.connect({ port, host: '127.0.0.1', servername: 'web.test' })
    client.on('error', () => {})
    let [received] = await once(web, 'received') as [Buffer]
    client.destroy()
    assert.equal(received.subarray(0, 12).toString('hex'), '0d0a0d0a000d0a515549540a')
    let reader = new HostnameReader()
    reader.push(received.subarray(28))
    assert.equal(reader.read(), 'web.test')
})

test('cierra sin responder un dominio desconocido o una conexión sin dominio', async (t) => {
    let { port } = await setup(t)
    assert.equal(await request(port, 'otro.test'), '')
    assert.equal(await request(port, 'web_test'), '')
})

test('corta la conexión y lo escribe en el registro si la web no responde', async (t) => {
    let { port } = await setup(t)
    assert.equal(await request(port, 'caida.test'), '')
    assert.ok(errors.mock.calls.some(call => String(call.arguments[0]).startsWith('Error con caida.test → 127.0.0.3')))
})

test('limita las conexiones abiertas por IP y las libera al cerrarse', async (t) => {
    let { port } = await setup(t, { MAX_CONNECTIONS_PER_IP: '5' })
    let sockets = await openIdle(port, 5)
    assert.equal(await request(port, 'web.test'), '')
    for (const socket of sockets) {
        socket.destroy()
    }
    await sleep(100)
    assert.equal(await request(port, 'web.test'), 'web 127.0.0.1')
})

test('bloquea la IP al llegar a STRIKES_TO_BAN faltas y lo escribe en el registro', async (t) => {
    let { port } = await setup(t, { STRIKES_TO_BAN: '3' })
    for (let i = 0; i < 3; i++) {
        await request(port, 'otro.test')
    }
    assert.equal(await request(port, 'web.test'), '')
    assert.ok(warnings.mock.calls.some(call => String(call.arguments[0]).startsWith('Bloqueada 127.0.0.1')))
})

/**
 * Envía unos bytes al puente en varios trozos, sin cerrar su lado, y espera a que se cierre la conexión
 *
 * @param port - El puerto del puente
 * @param chunks - Los trozos
 * @param delayMs - La espera entre trozos, en milisegundos
 * @returns Lo que ha respondido, vacío si no responde
 */
async function send(port: number, chunks: Buffer[], delayMs = 1): Promise<string> {
    let socket = net.connect({ port, host: '127.0.0.1', noDelay: true })
    let response = ''
    socket.on('data', chunk => response += chunk)
    socket.on('error', () => {})
    let closed = new Promise(resolve => socket.on('close', resolve))
    await once(socket, 'connect')
    for (const chunk of chunks) {
        if (socket.destroyed) {
            break
        }
        socket.write(chunk)
        await sleep(delayMs)
    }
    await closed
    return response
}

test('pasa una petición que llega byte a byte', async (t) => {
    let { port } = await setup(t)
    let bytes = [...Buffer.from('GET / HTTP/1.1\r\nHost: web.test\r\n\r\n')].map(byte => Buffer.from([byte]))
    assert.equal(await send(port, bytes), 'web 127.0.0.1')
})

test('cierra una conexión que intenta colar su propia cabecera PROXY', async (t) => {
    let { port } = await setup(t)
    let fake = Buffer.concat([
        Buffer.from('0d0a0d0a000d0a515549540a2111000c010203040a0000010001' + '01bb', 'hex'),
        Buffer.from('GET / HTTP/1.1\r\nHost: web.test\r\n\r\n'),
    ])
    assert.equal(await send(port, [fake]), '')
})

test('cierra con una falta 16 KB de cabeceras sin dominio', async (t) => {
    let { port } = await setup(t)
    let headers = Buffer.from(`GET / HTTP/1.1\r\nX: ${'a'.repeat(HostnameReader.MAX_FIRST_BYTES)}`)
    assert.equal(await send(port, [headers]), '')
    assert.ok(warnings.mock.calls.some(call => String(call.arguments[0]).endsWith('sin dominio o mal formado')))
})

test('cierra con una falta una conexión que no termina de decir su dominio a tiempo (slowloris)', async (t) => {
    let original = Bridge.FIRST_BYTES_TIMEOUT_MS
    Object.defineProperty(Bridge, 'FIRST_BYTES_TIMEOUT_MS', { value: 300 })
    t.after(() => Object.defineProperty(Bridge, 'FIRST_BYTES_TIMEOUT_MS', { value: original }))
    let { port } = await setup(t)
    let start = Date.now()
    let slow = Array(100).fill(Buffer.from('X'))
    assert.equal(await send(port, [Buffer.from('GET / HTTP/1.1\r\n'), ...slow], 20), '')
    assert.ok(Date.now() - start < 1000)
    assert.ok(warnings.mock.calls.some(call => String(call.arguments[0]).endsWith('no dice su dominio a tiempo')))
})

test('limita las conexiones nuevas por IP con RATE_PER_IP', async (t) => {
    let { port } = await setup(t, { RATE_PER_IP: '3' })
    for (let i = 0; i < 3; i++) {
        assert.equal(await request(port, 'web.test'), 'web 127.0.0.1')
    }
    assert.equal(await request(port, 'web.test'), '')
})

test('limita las conexiones abiertas en total con MAX_CONNECTIONS', async (t) => {
    let { port } = await setup(t, { MAX_CONNECTIONS: '3', ALLOWED_IPS: '127.0.0.1' })
    let sockets = await openIdle(port, 3)
    assert.equal(await request(port, 'web.test'), '')
    sockets[0]!.destroy()
    await sleep(100)
    assert.equal(await request(port, 'web.test'), 'web 127.0.0.1')
    for (const socket of sockets) {
        socket.destroy()
    }
})

test('las IP de ALLOWED_IPS no tienen límite de conexiones por IP', async (t) => {
    let { port } = await setup(t, { MAX_CONNECTIONS_PER_IP: '2', RATE_PER_IP: '2', ALLOWED_IPS: '127.0.0.1' })
    let sockets = await openIdle(port, 5)
    assert.equal(await request(port, 'web.test'), 'web 127.0.0.1')
    for (const socket of sockets) {
        socket.destroy()
    }
})

test('sigue funcionando después de un cliente que corta la conexión a medias', async (t) => {
    let { port } = await setup(t)
    for (let i = 0; i < 20; i++) {
        let socket = net.connect(port, '127.0.0.1')
        socket.on('error', () => {})
        await once(socket, 'connect')
        socket.write(i % 2 === 0 ? 'GET / HTTP/1.1\r\nHo' : 'GET / HTTP/1.1\r\nHost: web.test\r\n\r\n')
        socket.resetAndDestroy()
    }
    await sleep(100)
    assert.equal(await request(port, 'web.test'), 'web 127.0.0.1')
})

test('al apagar espera a que se cierren las conexiones abiertas', async (t) => {
    let { bridge, port } = await setup(t)
    let [socket] = await openIdle(port, 1)
    setTimeout(() => socket!.destroy(), 200)
    let start = Date.now()
    await bridge.shutdown()
    assert.ok(Date.now() - start < 1000)
    await assert.rejects(once(net.connect(port, '127.0.0.1'), 'connect'))
})
