# wld-operacion

App para operar WLD/USDT perpetuo en Binance. Es una sola app: la lectura de Perp WLD v2.7 (sesgo, ¿cuál sigo?, ejecución, patrones, radar y avisos) unida con la app de operación, más lo que se agregó en la versión 5.

Perp WLD sigue igual en su propio repositorio; esta app no lo toca. Lo que guarda en el teléfono va con su propio prefijo, aunque las dos vivan en el mismo dominio.

## Cómo funciona

- Corre en el navegador del teléfono o de la computadora y pide los datos a Binance desde ese mismo aparato. No hay servidor en medio.
- No guarda llaves ni contraseñas y no manda órdenes. Las operaciones las pones tú en Binance.
- Lee 12 temporalidades: pide diez a Binance (1 m, 3 m, 5 m, 15 m, 30 m, 1 h, 2 h, 4 h, 1 D y 1 S) y arma 45 m y 3 h en el aparato. La primera vez baja la historia completa; después solo las últimas velas, para gastar pocos datos.

## Qué muestra, de arriba hacia abajo

1. **Precio y gráfico** con la entrada, el stop, los tres TP y los niveles donde se rompe o se intensifica el sesgo.
2. **Sesgo del mercado con las 12 temporalidades**. Manda el grande: 1 S, 1 D y 4 h pesan 60 %.
3. **¿Cuál sigo?**: primero el impulso que sigue el mercado (dónde nació, hasta dónde llega, cuánto ha devuelto, dónde muere y dónde se extiende); después la estructura que lidera el ranking, con lo medido en la historia.
4. **Ejecución**: entrada, stop y los tres TP siempre, con lo que paga cada uno y si cae dentro de lo que suele recorrer el bloque o el día. Debajo, cantidad, apalancamiento y riesgo cuando el tamaño se puede ejecutar.
5. **Hasta dónde puede llegar**: recorrido típico y amplio del bloque de 6 horas y del día, medido con los últimos 90 días.
6. **Flujo en vivo**: compra y venta a mercado en 5 min, 15 min y 1 h, open interest de la última hora y liquidaciones desde que abriste la app.
7. **Bitácora automática**: la app anota sola cada plan que propone y cada patrón líder y los sigue con las velas de Binance. Lo que dicen Claude, ChatGPT y Gemini entra pegando su respuesta (el bloque que se les copia ya les pide terminar con la línea «VEREDICTO IA»). Lleva la cuenta de quién acierta.
8. **Patrones**, plegables: cada uno se abre para ver su detalle, cómo operarlo y lo medido.
9. **Vista de francotirador y mapa del día** (`operacion.html`): la versión 4 completa, con lo que manda por medias, las opciones macro y micro, el mapa del día y las señales.

## Lo medido con toda la historia de WLD

Del 24 de julio de 2023 al 30 de noviembre de 2026, con velas de 5 m del archivo público de Binance. Los números viven en `motor/medido.js` y la app los muestra junto a cada lectura.

- **Sesgo**: cuando marca tendencia, la dirección de las 4 horas siguientes coincidió 50 % de las veces. Sirve como mapa de quién manda, no como pronóstico.
- **Impulsos**: la probabilidad de que el precio vuelva al extremo del impulso antes de romper su origen es la misma que da la distancia (por ejemplo, 57 % con 38 a 50 % devuelto).
- **Patrones**, medidos como los ve la app en vivo (entrada al cierre de la vela que confirma o en el borde de la zona, stop e invalidación de la app, costo de 0.20 %): llegan a su objetivo lo mismo que da la distancia y dejan entre −0.4 R y 0 R por operación. El dato de la ventana de 210 velas («2 de 2») no sirve para decidir; el de la historia sí.
- **Tamaño del movimiento**: sí se repite (correlación 0.5 entre un bloque de 4 h y los seis anteriores). Por eso la app dice hasta dónde suele llegar el precio y si tus TP caben.

## Pruebas

Hace falta Node 18 o más nuevo.

```
node pruebas/lectura.mjs        # lectura nueva, con datos fabricados
node pruebas/autoprueba.mjs     # motor de la vista de operación, con datos fabricados
node pruebas/medir-impulsos.mjs <velas de 5 m en JSON> <salida.json>
node pruebas/medir-patrones.mjs index.html <velas de 5 m en JSON> <salida.json>
node pruebas/armar-medido.mjs <impulsos.json> <patrones.json>   # rehace motor/medido.js
```

Las velas de 5 m salen de `data.binance.vision` (el archivo público de Binance), que sí responde desde servidores en Estados Unidos; la API de Binance no.

## Carpetas

- `index.html`: la app (la lectura y la pantalla).
- `motor/lectura.js`: impulsos, alcance, flujo, bitácora y respuestas de las IA. Corre igual en el teléfono y en Node.
- `motor/medido.js`: lo medido con la historia.
- `operacion.html`, `app.js` y `motor/motor.js`: la vista de francotirador y mapa del día (versión 4).
- `reglas/` y `docs/`: reglas y evidencia de la versión 4.
- `pruebas/`: pruebas y mediciones.

## Aviso

Esto no es asesoría financiera y no promete ganancias. Operar perpetuos con apalancamiento puede hacer perder todo el margen.
