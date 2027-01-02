# Circuit de Monaco

En el selector de circuitos elige **Circuit de Monaco**. La referencia es la edición de 2025 del Gran Premio de Mónaco, con una vuelta nominal de 3.337 metros en sentido horario, 19 curvas y una zona de DRS que atraviesa la línea de meta. Para ir a boxes hay que tomar la bifurcación a la derecha al salir de La Rascasse. La asistencia de parada comienza al llegar a la línea blanca del carril de servicio.

## Geometría y referencias

- [Fórmula 1, GP de Mónaco de 2025](https://www.formula1.com/en/racing/2025/monaco/circuit), [FIA, documentación de la carrera](https://www.fia.com/events/fia-formula-one-world-championship/season-2025/monaco-grand-prix/eventtiming-information) y [referencias de curvas de MultiViewer](https://api.multiviewer.app/api/v1/circuits/22/2025).
- La planta se deriva del [GeoJSON de Tomislav Bacinger](https://github.com/bacinger/f1-circuits/blob/master/circuits/mc-1929.geojson). Se proyectó en metros locales, girando la recta hacia X positivo y fijando la meta en (0, 0, −130). Se interpoló el recorrido con una curva cúbica periódica, se suavizó y se ajustó su longitud. [MonacoSurvey.ts](../src/game/circuits/monaco/MonacoSurvey.ts) contiene los 840 puntos remuestreados. El motor calcula la rasante y las anchuras a intervalos de un metro.
- © [Colaboradores de OpenStreetMap](https://www.openstreetmap.org/copyright), extracto de [Geofabrik](https://download.geofabrik.de/europe/monaco.html). Se utilizaron las plantas de los edificios, la vía de boxes 850261588 y los perfiles de los muelles 166624054, 166624056, 398370260 y 1424754015. Los datos geográficos derivados están disponibles bajo [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) en los archivos [MonacoBlocks.ts](../src/game/circuits/monaco/MonacoBlocks.ts), [MonacoLayout.ts](../src/game/circuits/monaco/MonacoLayout.ts) y [MonacoHarbour.ts](../src/game/circuits/monaco/MonacoHarbour.ts).
- El relieve de fondo procede de [Mapzen Terrain Tiles, Skadi N43E007](https://registry.opendata.aws/terrain-tiles/), con datos SRTM de NASA. Las terrazas se adaptaron a las calles y edificios.
- La foto del selector es [Monaco Port and Track](https://commons.wikimedia.org/wiki/File:Monaco_Port_and_Track.jpg), de Mike Norton, [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). El circuito utiliza los mapas de asfalto y el entorno de iluminación ya incluidos en el juego.

## Límites de la recreación

La planta geográfica es la referencia de la conducción, el minimapa, la IA y las barreras. El perfil vertical, las anchuras, los radios de algunos bordillos, los puntos de cronometraje y los límites del DRS se han estimado. La zona de boxes, sus accesos y la parrilla se han adaptado a la escala de los coches y al sistema de paradas del juego. Las fachadas, el mobiliario urbano, las gradas, los yates, el agua, la vegetación y el interior del túnel son interpretaciones generadas con código. Las velocidades de los pilotos y el giro a baja velocidad están ajustados a la física del juego. Una comparación centimétrica con el trazado real requeriría un levantamiento topográfico de la configuración de carrera.

## Luz, superficies y movimiento

La luz solar y las sombras siguen la posición del sol en el cielo HDR [Kloofendal 48d Partly Cloudy Pure Sky](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) de Poly Haven (CC0), ya incluido en el juego. Al cargar el circuito se estima el horizonte urbano en 1.024 puntos del recorrido y 128 direcciones por punto a partir de las alturas de los edificios. La pintura del coche del jugador y el asfalto consultan ese mapa. Los reflejos de los edificios y las luminarias son aproximaciones calculadas en el material.

La exposición se adapta a la posición de la cámara al entrar o salir del túnel. Las hileras de luces, las ventanas hacia el puerto y sus reflejos comparten las mismas divisiones de la galería. El asfalto usa mapas de color, normales y rugosidad de 2K, modulados por las trazadas, las reparaciones y los bordes. Las barreras y los revestimientos del túnel usan mapas de relieve y rugosidad generados al cargar la pista.

En el puerto, las olas mueven los barcos y deforman los reflejos de los cascos. Una textura de 512 × 512 recoge las posiciones de los amarres y los muelles para estimar la espuma y los reflejos cercanos. La lancha y su estela comparten posición y rumbo. En boxes, el panel de cronometraje usa los datos de la partida y los monitores del interior de los garajes son decorativos.

La distancia a la que se dibujan las mallas de las vallas, los postes y la publicidad pequeña se adapta al perfil gráfico. La cámara libre conserva estos elementos a cualquier distancia.

## Verificación

Las pruebas específicas se ejecutan desde la raíz del proyecto con las dependencias instaladas.

```sh
node --import tsx --test src/game/circuits/monaco/*.test.ts src/game/ai/MonacoAI.test.ts
```

Comprueban la continuidad del eje y los bordes, las plazas de salida, la meta por las dos vías, los límites del DRS, la retirada lateral del Safety Car a los diez segundos, la cámara del túnel y los paneles. Las de iluminación revisan la alineación del sol, la estabilidad de las sombras, la adaptación al túnel, la restauración de los materiales y los mapas de normales. Las pruebas de conducción incluyen vueltas de IA en ambos extremos de dificultad, una salida con el jugador detenido y dos compañeros compartiendo garaje.

## Licencia de la planta del circuito

Copyright (c) 2019-2025 Tomislav Bacinger

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
