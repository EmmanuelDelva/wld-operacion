# wld-operacion

App para operar WLD/USDT perpetuo en Binance. Es una sola app: la lectura de Perp WLD v2.7 (sesgo, ¿cuál sigo?, ejecución, patrones, radar y avisos) unida con la app de operación, más lo que se agregó en las versiones 5 y 6.

Perp WLD sigue igual en su propio repositorio; esta app no lo toca. Lo que guarda en el teléfono va con su propio prefijo, aunque las dos vivan en el mismo dominio.

## Cómo funciona

- Corre en el navegador del teléfono o de la computadora y pide los datos a Binance desde ese mismo aparato. No hay servidor en medio.
- Lo único que no viene de Binance es el marcador de avisos: un archivo de este repositorio que GitHub rehace solo dos veces al día, gratis.
- No guarda llaves ni contraseñas y no manda órdenes. Las operaciones las pones tú en Binance.
- Lee 12 temporalidades: pide diez a Binance (1 m, 3 m, 5 m, 15 m, 30 m, 1 h, 2 h, 4 h, 1 D y 1 S) y arma 45 m y 3 h en el aparato. La primera vez baja la historia completa; después solo las últimas velas, para gastar pocos datos.

## Qué muestra, de arriba hacia abajo

Arriba de todo, desde el 22 de diciembre de 2026:

- **Señal de 1 hora, en vivo** (a prueba, sin dinero). Con operación abierta: entrada, stop, primera salida, salida final, dónde va el precio y qué hacer. Sin operación: qué condiciones ya se cumplen y qué falta. Es la misma regla del indicador “Señal WLD 1 hora” de TradingView: el precio regresa a la EMA 20 en velas de 1 hora, a favor de la tendencia de 4 horas y con el interés abierto mayor que 4 horas antes. Stop a 3 veces lo que WLD se mueve en una hora (ATR de 14), la mitad sale a 1.5 y el stop pasa a la entrada, el resto a 6, cierre a las 72 horas.
- **Marcador de tus avisos**: cómo han salido la señal, los cruces de EMA y el Lorentzian en 3 años y cómo va saliendo en la prueba, con compras y ventas por separado. Cuenta desde el 22 de diciembre a las 18:00 de Guadalajara. WLD-OS no aparece: su indicador solo corre en TradingView.

Y después:

1. **Precio y gráfico** con la entrada, el stop, los tres TP y los niveles donde se rompe o se intensifica el sesgo.
2. **Sesgo del mercado con las 12 temporalidades**. Manda el grande: 1 S, 1 D y 4 h pesan 60 %.
3. **¿Cuál sigo?**: primero el impulso que sigue el mercado (dónde nació, hasta dónde llega, cuánto ha devuelto, dónde muere y dónde se extiende); después la estructura que lidera el ranking, con lo medido en la historia.
4. **Ejecución**: entrada, stop y los tres TP siempre, con lo que paga cada uno y si cae dentro de lo que suele recorrer el bloque o el día. Debajo, cantidad, apalancamiento y riesgo cuando el tamaño se puede ejecutar.
5. **Francotirador · la mira** (versión 6): toma cualquier idea (el plan del sistema, el patrón líder, la última IA o la tuya, con lado y precio) y arma el disparo: entrada con orden límite, stop detrás de la estructura más medio ATR de 15 m con un mínimo de 1.5 %, los tres TP en los niveles típico y amplio del bloque y del día, la probabilidad de llegar a cada uno, el costo con límite y a mercado, lo que vale la escalera si el precio se mueve al azar y el tamaño. El botón «Entré» registra tu operación en la bitácora con el flujo, el open interest y las liquidaciones de ese momento.
6. **Hasta dónde puede llegar**: recorrido típico y amplio del bloque de 6 horas y del día, medido con los últimos 90 días.
7. **Flujo en vivo**: compra y venta a mercado en 5 min, 15 min y 1 h, open interest de la última hora y liquidaciones desde que abriste la app.
8. **Bitácora automática**: la app anota sola cada plan que propone y cada patrón líder y los sigue con las velas de Binance. Tus operaciones entran con «Entré»; lo que dicen Claude, ChatGPT y Gemini, pegando su respuesta (el bloque que se les copia ya les pide terminar con la línea «VEREDICTO IA»). Cada jugador se compara con lo que daría el azar con la misma distancia, después de costos.
9. **Patrones**, plegables: cada uno se abre para ver su detalle, cómo operarlo y lo medido. Order blocks y FVG llevan la etiqueta «sin ventaja»: se ven, pero no compiten en «¿Cuál sigo?» ni disparan planes.

**Semáforo** (versión 6): el sesgo, el impulso, cada patrón y cada jugador de la bitácora llevan una etiqueta. Verde solo si le gana al azar con al menos 150 casos, con el intervalo del 95 % completo arriba y al menos 0.10 R por operación después de costos; ámbar si llega más que el azar pero falta muestra o con costos no gana lo suficiente; gris si no se distingue del azar; rojo si es peor.

La vista anterior de francotirador y mapa del día (versión 4) quedó de respaldo en `respaldo/`.

## Lo medido con toda la historia de WLD

Del 24 de julio de 2023 al 30 de noviembre de 2026, con velas de 5 m del archivo público de Binance. Los números viven en `motor/medido.js` y la app los muestra junto a cada lectura.

- **Sesgo**: cuando marca tendencia, la dirección de las 4 horas siguientes coincidió 50 % de las veces. Sirve como mapa de quién manda, no como pronóstico.
- **Impulsos**: la probabilidad de que el precio vuelva al extremo del impulso antes de romper su origen es la misma que da la distancia (por ejemplo, 57 % con 38 a 50 % devuelto).
- **Patrones**, medidos como los ve la app en vivo (entrada al cierre de la vela que confirma o en el borde de la zona, stop e invalidación de la app, costo de 0.20 %): llegan a su objetivo lo mismo que da la distancia y dejan entre −0.4 R y 0 R por operación. El dato de la ventana de 210 velas («2 de 2») no sirve para decidir; el de la historia sí.
- **Tamaño del movimiento**: sí se repite (correlación 0.5 entre un bloque de 4 h y los seis anteriores). Por eso la app dice hasta dónde suele llegar el precio y si tus TP caben.
- **Francotiradores** (6 de diciembre de 2026): se midieron los diseños que propusieron ChatGPT (recuperación tras barrido, continuación con retesteo y orden límite en el 50 % del impulso), Gemini (rechazo en el retroceso del impulso y en el extremo típico del bloque) y Claude (agotamiento del alcance amplio). Todos llegan a sus objetivos lo mismo que da la distancia y antes de costos ganan cero; con costos pierden entre 0.04 y 0.59 R por operación. Por eso la mira no promete dirección: da el precio de cada disparo y baja el costo.

## Pruebas

Hace falta Node 18 o más nuevo.

```
node pruebas/lectura.mjs        # lectura, mira y semáforo, con datos fabricados
node pruebas/retroceso.mjs      # la señal de 1 hora; con un archivo de referencia la compara con Python (410 de 410 operaciones iguales)
python3 marcador/calcula.py     # rehace el marcador; con --medido, toda la historia (necesita numpy, pandas y numba)
python3 pruebas/francotiradores/medir_gemini.py <velas de 5 m en JSON>       # y medir_modalidades.py, medir_agotamiento.py
node pruebas/medir-impulsos.mjs <velas de 5 m en JSON> <salida.json>
node pruebas/medir-patrones.mjs index.html <velas de 5 m en JSON> <salida.json>
node pruebas/armar-medido.mjs <impulsos.json> <patrones.json>   # rehace motor/medido.js
```

Las velas de 5 m salen de `data.binance.vision` (el archivo público de Binance), que sí responde desde servidores en Estados Unidos; la API de Binance no.

## Carpetas

- `index.html`: la app (la lectura y la pantalla).
- `motor/lectura.js`: impulsos, alcance, flujo, bitácora, respuestas de las IA, la mira y el semáforo. Corre igual en el teléfono y en Node.
- `motor/medido.js`: lo medido con la historia.
- `motor/retroceso.js` y `motor/vivo.js`: la señal de 1 hora y las dos tarjetas de arriba.
- `marcador/`: `calcula.py` vuelve a sacar cada aviso con las velas públicas de Binance; `marcador.json` es lo que lee la app y `medido.json` lo de 3 años. `lorentzian.py` es un port a Python del indicador “Machine Learning: Lorentzian Classification” de jdehorty, con su licencia MPL 2.0.
- `.github/workflows/marcador.yml`: la corrida automática, a las 06:23 y 13:23 de Guadalajara.
- `pruebas/`: pruebas y mediciones; `pruebas/francotiradores/` tiene la medición de los diseños de las tres IA.
- `respaldo/`: la vista de francotirador y mapa del día de la versión 4, con su motor, reglas, evidencia y pruebas. Sigue abriendo en `respaldo/operacion.html`, pero ya no se usa.

## Aviso

Esto no es asesoría financiera y no promete ganancias. Operar perpetuos con apalancamiento puede hacer perder todo el margen.
