/**
 * Pruebas de Config: los valores por defecto, las rutas y los errores de las variables no válidas.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Config } from '../src/Config.mts'

test('valores por defecto', () => {
    let config = new Config({ ROUTES: 'web.test=web1' })
    assert.deepEqual(config.ports, [80, 443])
    assert.equal(config.listenAddress, undefined)
    assert.equal(config.proxyProtocol, false)
    assert.equal(config.maxConnections, 10000)
    assert.equal(config.maxConnectionsPerIp, 300)
    assert.equal(config.ratePerIp, 1000)
    assert.equal(config.strikesToBan, 50)
    assert.equal(config.banMs, 900 * 1000)
    assert.equal(config.allowedIps.size, 0)
})

test('cada dominio incluye su www.', () => {
    let config = new Config({ ROUTES: ' WWW.Web.Test = Web1 , otro.test=10.0.0.2' })
    assert.equal(config.target('web.test'), 'web1')
    assert.equal(config.target('www.web.test'), 'web1')
    assert.equal(config.target('otro.test'), '10.0.0.2')
    assert.equal(config.target('nada.test'), undefined)
})

test('lee las variables', () => {
    let config = new Config({
        ROUTES: 'web.test=web1',
        PORTS: '8080, 8443',
        LISTEN_ADDRESS: '127.0.0.1',
        PROXY_PROTOCOL: 'true',
        BAN_SECONDS: '5',
        ALLOWED_IPS: '1.2.3.4, 2001:db8::1',
    })
    assert.deepEqual(config.ports, [8080, 8443])
    assert.equal(config.listenAddress, '127.0.0.1')
    assert.equal(config.proxyProtocol, true)
    assert.equal(config.banMs, 5000)
    assert.deepEqual([...config.allowedIps], ['1.2.3.4', '20010db800000000/64'])
})

test('no arranca con una variable no válida', () => {
    let invalid: NodeJS.ProcessEnv[] = [
        {},
        { ROUTES: ' , ' },
        { ROUTES: 'web.test' },
        { ROUTES: 'web.test=a=b' },
        { ROUTES: 'web_test=web1' },
        { ROUTES: 'web.test=web1', PORTS: '70000' },
        { ROUTES: 'web.test=web1', MAX_CONNECTIONS: '0' },
        { ROUTES: 'web.test=web1', RATE_PER_IP: 'muchas' },
        { ROUTES: 'web.test=web1', LISTEN_ADDRESS: 'localhost' },
        { ROUTES: 'web.test=web1', ALLOWED_IPS: '1.2.3' },
        { ROUTES: 'web.test=web1', PORTS: '0' },
        { ROUTES: 'web.test=web1', PORTS: '0x50' },
        { ROUTES: 'web.test=web1', PORTS: '80,' },
        { ROUTES: 'web.test=web1', MAX_CONNECTIONS: '0x10' },
        { ROUTES: 'web.test=web1', MAX_CONNECTIONS: '1e3' },
        { ROUTES: 'web.test=web1', MAX_CONNECTIONS: '10.5' },
        { ROUTES: 'web.test=web1', MAX_CONNECTIONS: '-5' },
        { ROUTES: 'web.test=web1', MAX_CONNECTIONS: 'Infinity' },
        { ROUTES: 'web.test=web1', BAN_SECONDS: '99999999999999999999' },
        { ROUTES: 'web.test=web1', LISTEN_ADDRESS: '1.2.3.4:80' },
        { ROUTES: 'web.test\0=web1' },
        { ROUTES: `${'a'.repeat(254)}=web1` },
    ]
    for (const env of invalid) {
        assert.throws(() => new Config(env), Error, JSON.stringify(env))
    }
})
