# Comprobación de carreras con tráfico

## Cómo reproducir las simulaciones

Desde la raíz del proyecto con las dependencias instaladas, ejecuta las siguientes órdenes.

```sh
node --import tsx --test src/game/ai/Racecraft.test.ts
node --import tsx scripts/race-benchmark.mjs
node --import tsx scripts/race-benchmark.mjs 9 20 52
node --import tsx scripts/race-benchmark.mjs 20 6 4
```

El primer argumento del simulador indica las vueltas, el segundo el tamaño de la parrilla y el tercero la semilla. Cada ejecución recorre ambos circuitos en dificultad Profesional. Una IA ocupa el puesto del jugador y la simulación incluye las colisiones entre coches. Quedan fuera los muros, la representación gráfica, la entrada manual y el sonido.

Con vueltas a cero se ejecutan 480 intervalos de calentamiento y se miden 1.800 intervalos de dos pasos de física a 120 Hz. El campo `milliseconds` recoge mediana, percentil 95 y percentil 99 en ese orden. Para comparar cambios, alterna las versiones en la misma máquina sin otras cargas intensivas.

En carreras completas, `contacts` cuenta secuencias consecutivas en que la resolución de colisiones desplazó algún coche en X. `overlaps` cuenta detecciones de centros separados menos de dos metros con al menos un coche entrando en boxes o circulando por ellos. `maxStuck` mide el periodo continuo más largo con algún coche activo en pista por debajo de 1 m/s tras los primeros diez segundos. Estos indicadores sirven para localizar incidencias y no identifican todos los contactos posibles.

## Comparación con c49e32b

Mediana de tres ejecuciones alternadas por versión, con 20 coches. Los números representan milisegundos de simulación por intervalo.

| Circuito | Mediana anterior | Mediana nueva | P95 anterior | P95 nuevo |
| --- | ---: | ---: | ---: | ---: |
| Circuit 1 | 0,199 | 0,185 | 0,932 | 0,672 |
| Barcelona | 0,353 | 0,272 | 0,924 | 0,628 |

En una prueba gráfica separada se alternaron ambas versiones de la parrilla de 19 rivales con cámara fija a 840 × 420, antialiasing y una superficie plana. La escena pasó de 220 a 150 llamadas de dibujo y de 305.042 a 214.308 triángulos. Chromium usó SwiftShader y lectura síncrona de píxeles. La variabilidad del tiempo por cuadro fue alta. Para evaluar la fluidez en un teléfono hace falta medir el juego completo en ese dispositivo.

En la última simulación de nueve vueltas con semilla 52 se clasificaron los 20 pilotos en los dos circuitos. Se registraron tres secuencias de contacto en Circuit 1 y cuatro en Barcelona, sin detecciones de solapamiento en boxes ni coches detenidos en pista después de la salida.
