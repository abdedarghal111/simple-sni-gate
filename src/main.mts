/**
 * Punto de entrada: lee la configuración de las variables de entorno ({@link Config}), arranca el puente
 * ({@link Bridge}) y lo apaga de forma ordenada con SIGTERM o SIGINT. Si no puede arrancar, escribe el motivo y sale
 * con código 1.
 */
import { Bridge } from './Bridge.mts'
import { Config } from './Config.mts'

try {
    let bridge = new Bridge(new Config())
    await bridge.start()
    let stop = async () => {
        await bridge.shutdown()
        process.exit(0)
    }
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
} catch (error) {
    console.error(`No se puede arrancar: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
}
