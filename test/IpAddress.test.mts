/**
 * Pruebas de IpAddress: la forma sin prefijo, los bytes y el grupo de las IP.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IpAddress } from '../src/IpAddress.mts'

test('quita el prefijo de las IPv4 dentro de IPv6', () => {
    assert.equal(IpAddress.plain('::ffff:1.2.3.4'), '1.2.3.4')
    assert.equal(IpAddress.plain('2001:db8::1'), '2001:db8::1')
})

test('da los bytes de IPv4 e IPv6', () => {
    assert.equal(IpAddress.bytes('1.2.3.4').toString('hex'), '01020304')
    assert.equal(IpAddress.bytes('2001:db8::1').toString('hex'), '20010db8000000000000000000000001')
    assert.equal(IpAddress.bytes('::').toString('hex'), '0'.repeat(32))
    assert.equal(IpAddress.bytes('64:ff9b::1.2.3.4').toString('hex'), '0064ff9b000000000000000001020304')
})

test('agrupa las IPv6 por su /64', () => {
    assert.equal(IpAddress.group('::ffff:1.2.3.4'), '1.2.3.4')
    assert.equal(IpAddress.group('2001:db8:0:1::5'), '20010db800000001/64')
    assert.equal(IpAddress.group('2001:db8:0:1:ffff::'), IpAddress.group('2001:db8:0:1::5'))
    assert.notEqual(IpAddress.group('2001:db8:0:2::5'), IpAddress.group('2001:db8:0:1::5'))
})
