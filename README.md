# Apex GT Circuito

Juego de carreras con dos circuitos, **Circuit 1** y **Barcelona-Catalunya**. En **Conducción libre** o en carrera, abre el selector de pista y elige **Barcelona-Catalunya** para recorrer la configuración de Fórmula 1 de 2025.

El [informe del circuito](docs/Fuentes-Barcelona.md) recoge los datos geográficos, las licencias y las aproximaciones del modelo de Montmeló.

## Gran Premio y modo Carrera

En **Parrilla e IA** puedes elegir 2, 6, 10 o 20 coches en total, incluido el tuyo. La selección inicial es de 6 coches en nivel Profesional. Los cinco niveles, de Novato a Leyenda, cambian el ritmo, el tiempo de reacción, la frenada y el espacio que dejan los rivales.

El control **Motores rivales** regula los dos coches cercanos que oyes en estéreo. Ponlo al 0 % para silenciarlos sin cambiar tu motor. En una temporada, cada piloto conserva los puntos de las carreras anteriores aunque reduzcas la parrilla.

## Contenido

- `src/`: código fuente de la aplicación.
- `public/`: recursos públicos y multimedia.
- `dist/`: compilación distribuible.
- `package.json`: configuración y scripts del proyecto.

## Ejecución local

Instala las dependencias y ejecuta el servidor de desarrollo:

```bash
npm install
npm run dev
```

Para generar una compilación de producción:

```bash
npm run build
```

## Nota

Los archivos multimedia y modelos incluidos pertenecen al material entregado con este proyecto. Revisa sus licencias antes de redistribuirlos fuera de este repositorio.
