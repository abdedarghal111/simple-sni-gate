/**
 * Pruebas de Guard: el límite de conexiones nuevas, las faltas, los bloqueos y las IP permitidas.
 */
import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { Config } from '../src/Config.mts'
import { Guard } from '../src/Guard.mts'

let warnings: ReturnType<typeof mock.method>
let guard: Guard

beforeEach(() => {
    mock.restoreAll()
    warnings = mock.method(console, 'warn', () => {})
    guard = new Guard(new Config({
        ROUTES: 'web.test=web1',
        RATE_PER_IP: '3',
        STRIKES_TO_BAN: '2',
        BAN_SECONDS: '60',
        ALLOWED_IPS: '9.9.9.9',
    }))
})

test('admite RATE_PER_IP conexiones nuevas por ventana', () => {
    for (let i = 0; i < 3; i++) {
        assert.equal(guard.admit('1.1.1.1', 0), true)
    }
    assert.equal(guard.admit('1.1.1.1', 0), false)
    assert.equal(guard.admit('2.2.2.2', 0), true)
    assert.equal(guard.admit('1.1.1.1', Guard.RATE_WINDOW_MS), true)
})

test('bloquea con STRIKES_TO_BAN faltas hasta que pasa BAN_SECONDS', () => {
    guard.strike('1.1.1.1', 'dominio desconocido', 0)
    assert.equal(guard.admit('1.1.1.1', 0), true)
    guard.strike('1.1.1.1', 'dominio desconocido', 0)
    assert.equal(guard.admit('1.1.1.1', 0), false)
    assert.equal(guard.admit('1.1.1.1', 59 * 1000), false)
    assert.equal(guard.admit('1.1.1.1', 60 * 1000), true)
    assert.match(String(warnings.mock.calls.at(-1)?.arguments[0]), /^Bloqueada 1\.1\.1\.1 durante 60 s/)
})

test('pasarse del límite de conexiones nuevas no cuenta como falta', () => {
    for (let i = 0; i < 10; i++) {
        guard.admit('1.1.1.1', 0)
    }
    assert.equal(guard.admit('1.1.1.1', Guard.RATE_WINDOW_MS), true)
    assert.equal(warnings.mock.callCount(), 0)
})

test('las faltas caducan con su ventana', () => {
    guard.strike('1.1.1.1', 'dominio desconocido', 0)
    guard.strike('1.1.1.1', 'dominio desconocido', Guard.STRIKES_WINDOW_MS)
    assert.equal(guard.admit('1.1.1.1', Guard.STRIKES_WINDOW_MS), true)
})

test('las IP permitidas no tienen límites ni bloqueos', () => {
    for (let i = 0; i < 10; i++) {
        guard.strike('9.9.9.9', 'dominio desconocido', 0)
        assert.equal(guard.admit('9.9.9.9', 0), true)
    }
    assert.equal(guard.isExempt('9.9.9.9'), true)
    assert.equal(warnings.mock.callCount(), 0)
})

test('con MAX_TRACKED_IPS contadores no apunta más IP, para no llenar la memoria', () => {
    for (let i = 0; i < Guard.MAX_TRACKED_IPS; i++) {
        guard.admit(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`, 0)
    }
    for (let i = 0; i < 10; i++) {
        assert.equal(guard.admit('1.1.1.1', 0), true)
    }
    guard.sweep(Guard.RATE_WINDOW_MS)
    for (let i = 0; i < 3; i++) {
        guard.admit('1.1.1.1', Guard.RATE_WINDOW_MS)
    }
    assert.equal(guard.admit('1.1.1.1', Guard.RATE_WINDOW_MS), false)
})

test('sweep borra los bloqueos caducados', () => {
    guard.strike('1.1.1.1', 'dominio desconocido', 0)
    guard.strike('1.1.1.1', 'dominio desconocido', 0)
    guard.sweep(60 * 1000)
    assert.equal(guard.admit('1.1.1.1', 60 * 1000), true)
})
