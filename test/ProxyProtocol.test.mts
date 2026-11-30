/**
 * Pruebas de ProxyProtocol: la cabecera PROXY v2 con IPv4, con IPv6 y de tipo LOCAL.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ProxyProtocol } from '../src/ProxyProtocol.mts'

const SIGNATURE = '0d0a0d0a000d0a515549540a'

test('cabecera con IPv4, también si llega como IPv4 dentro de IPv6', () => {
    let header = ProxyProtocol.header({ address: '::ffff:1.2.3.4', port: 50000 }, { address: '::ffff:10.0.0.1', port: 443 })
    assert.equal(header.toString('hex'), `${SIGNATURE}2111000c` + '01020304' + '0a000001' + 'c350' + '01bb')
})

test('cabecera con IPv6', () => {
    let header = ProxyProtocol.header({ address: '2001:db8::1', port: 1 }, { address: '::1', port: 80 })
    assert.equal(header.toString('hex'),
        `${SIGNATURE}21210024` + '20010db8000000000000000000000001' + '00000000000000000000000000000001' + '0001' + '0050')
})

test('destino de otra familia: va con la IP vacía', () => {
    let header = ProxyProtocol.header({ address: '1.2.3.4', port: 1 }, { address: '::1', port: 80 })
    assert.equal(header.subarray(20, 24).toString('hex'), '00000000')
})

test('cabecera con los puertos más altos y una IPv6 con zona', () => {
    let header = ProxyProtocol.header({ address: 'fe80::1%eth0', port: 65535 }, { address: '::1', port: 65535 })
    assert.equal(header.subarray(16, 32).toString('hex'), 'fe800000000000000000000000000001')
    assert.equal(header.subarray(-4).toString('hex'), 'ffffffff')
})

test('IP del visitante no válida: cabecera LOCAL', () => {
    let header = ProxyProtocol.header({ address: '', port: 0 }, { address: '1.2.3.4', port: 80 })
    assert.equal(header.toString('hex'), `${SIGNATURE}20000000`)
})
