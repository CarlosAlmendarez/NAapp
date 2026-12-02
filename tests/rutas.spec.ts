import { test, expect } from "@playwright/test";
import {
  login,
  prisma,
  CREDENCIALES,
  seccionDePrueba,
  claveElectorDePrueba,
} from "./helpers";
import { encryptField, decryptField } from "../src/lib/crypto";

/**
 * Módulo de Rutas: el Representante General (RG) recorre las casillas de
 * su distrito local capturando los datos de UNA persona (el enlace) por
 * formulario, y va encadenando hacia abajo las casillas a las que esa
 * misma persona aplica (buscándolas por distrito, sección/nombre o
 * municipio, con "+"/"-" para agregarlas o quitarlas) antes de guardar
 * todas juntas con un solo botón — contra la base de PRUEBA (ver npm run
 * test:e2e). Las casillas de prueba se crean con el Admin general
 * (marcadas con "PRUEBA-E2E" en `coloniaLocalidad`) para que
 * tests/global-teardown.ts las borre al terminar — el enlace se borra en
 * cascada junto con ellas.
 */
const MARCADOR = "PRUEBA-E2E";

/** Botón de guardar: "Guardar ruta" al crear, "Guardar cambios de la ruta" al editar. */
const GUARDAR_RUTA = /^Guardar (ruta|cambios de la ruta)$/;

/** Distrito exacto que tiene asignado el RG de prueba (ver scripts/sembrar-usuarios-prueba.ts). */
const DISTRITO_RG = "2. SALINAS";

async function crearCasillaDePrueba(
  page: import("@playwright/test").Page,
  distritoLocal: string,
  municipio: string,
  // false por defecto: hace login como Admin de casillas primero (desde
  // que crear casillas es exclusivo de ADMIN_CASILLAS). Al crear
  // MÁS de una casilla seguida en la misma `page` dentro de un mismo
  // test, pasar `true` a partir de la segunda — reintentar login() con
  // una sesión ya activa solo redirige a /dashboard sin mostrar el
  // formulario, y login() se queda esperando un campo que nunca aparece
  // (mismo bug ya documentado más abajo, en "Admin general también...").
  yaLogueado = false
): Promise<{ casillaId: string; seccion: number }> {
  if (!yaLogueado) {
    await login(page, CREDENCIALES.adminCasillas);
  }
  await page.goto("/casillas/nueva");

  const seccion = seccionDePrueba();
  await page.getByLabel("Distrito local").fill(distritoLocal);
  await page.getByLabel("Municipio").click();
  await page.getByRole("option", { name: municipio }).click();
  await page.getByLabel("Sección").fill(String(seccion));
  await page.getByLabel(/Tipo de casilla/).fill("B");
  await page.getByLabel("Colonia / localidad").fill(MARCADOR);
  await page.getByLabel("Domicilio").fill("Calle de prueba rutas");
  await page.getByLabel(/Ubicación/).fill("Ubicación de prueba rutas");
  await page.getByRole("button", { name: "Crear casilla" }).click();

  // Ver la nota en tests/casillas.spec.ts sobre por qué no usar
  // waitForURL con una regex ambigua aquí.
  await expect(page.getByText(`Sección ${seccion}`)).toBeVisible({ timeout: 10000 });
  const casillaId = page.url().split("/casillas/")[1]!;
  expect(casillaId).not.toBe("nueva");
  return { casillaId, seccion };
}

/** Recalcula las estadísticas de Rutas del RG directamente en BD, para comparar contra la UI. */
async function statsEsperadasDeRuta(): Promise<{
  total: number;
  capturadas: number;
  porcentaje: number;
}> {
  const total = await prisma.casilla.count({ where: { distritoLocal: DISTRITO_RG } });
  const capturadas = await prisma.enlaceCasilla.count({
    where: { casilla: { distritoLocal: DISTRITO_RG } },
  });
  return {
    total,
    capturadas,
    porcentaje: total === 0 ? 0 : Math.round((capturadas / total) * 100),
  };
}

async function capturarEnlace(
  page: import("@playwright/test").Page,
  casillaId: string,
  datos: { nombre: string; apellidoPaterno: string; telefono: string }
): Promise<void> {
  await page.goto(`/rutas/${casillaId}`);
  await page.getByLabel("Nombre(s)").fill(datos.nombre);
  await page.getByLabel("Apellido paterno").fill(datos.apellidoPaterno);
  await page.getByLabel(/Clave de elector/).fill(claveElectorDePrueba());
  await page.getByLabel("Teléfono").fill(datos.telefono);
  await page.getByLabel("Correo electrónico").fill("prueba@example.com");
  await page.getByRole("button", { name: GUARDAR_RUTA }).click();
  await page.waitForURL(/\/rutas$/);
}

/**
 * Todo lo que crea/captura casillas en el distrito del RG (2. SALINAS) vive
 * en UN solo describe.serial: `fullyParallel: true` (playwright.config.ts)
 * corre bloques serial distintos en workers distintos, y varias de estas
 * pruebas comparan conteos "antes/después" — si dos bloques mutaran el
 * mismo distrito en paralelo, esas comparaciones de delta se volverían
 * flaky por una razón ajena a la app. Mantenerlo todo en una sola cadena
 * serial es lo que garantiza que nada más lo toca mientras corre.
 */
test.describe.serial("Rutas: captura, orden, validaciones y dashboard del RG", () => {
  let casillaId = "";
  let seccion = 0;

  test("el Admin de casillas prepara una casilla de prueba en el distrito del RG", async ({
    page,
  }) => {
    const creada = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS");
    casillaId = creada.casillaId;
    seccion = creada.seccion;
  });

  test("el RG ve la casilla como pendiente en /rutas", async ({ page }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto("/rutas");
    await expect(page.getByText(`Sección ${seccion}`)).toBeVisible();

    const fila = page.locator("div", { hasText: `Sección ${seccion}` }).last();
    await expect(fila.getByText("Pendiente")).toBeVisible();
  });

  test("el RG captura el enlace de la casilla", async ({ page }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaId}`);

    await page.getByLabel("Nombre(s)").fill("Rosa");
    await page.getByLabel("Apellido paterno").fill("Hernández");
    await page.getByLabel(/Clave de elector/).fill(claveElectorDePrueba());
    await page.getByLabel("Teléfono").fill("4441234567");
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await page.waitForURL(/\/rutas$/);
    await expect(page.getByText(`Sección ${seccion}`)).toBeVisible();
    await expect(page.getByText("Rosa Hernández")).toBeVisible();
    await expect(page.getByText("Tel: 4441234567")).toBeVisible();
  });

  test("el RG ya no ve la sección de Enlace en el detalle de la casilla (solo desde /rutas)", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto(`/casillas/${casillaId}`);
    // El RG siempre debe capturar/editar desde /rutas — el detalle de la
    // casilla ya no le ofrece ese atajo (ver
    // src/app/(app)/casillas/[id]/page.tsx).
    await expect(page.getByRole("heading", { name: "Enlace de casilla" })).toHaveCount(0);
  });

  test("Admin general SÍ ve y puede editar el Enlace desde el detalle de la casilla", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.adminGeneral);
    await page.goto(`/casillas/${casillaId}`);
    await expect(page.getByRole("heading", { name: "Enlace de casilla" })).toBeVisible();
    // El nombre aparece también en "Representante General (RG) de esta
    // casilla"; aquí se busca la línea propia del Enlace.
    await expect(page.getByText(/^rosa hernández$/i)).toBeVisible();
    await expect(page.getByRole("link", { name: "Editar" })).toBeVisible();
  });

  test("editar el enlace ya capturado actualiza los datos sin perder el orden de captura", async ({
    page,
  }) => {
    const antes = await prisma.enlaceCasilla.findUnique({ where: { casillaId } });
    expect(antes).not.toBeNull();

    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaId}`);
    await expect(page.getByLabel("Nombre(s)")).toHaveValue("ROSA");
    await page.getByLabel("Nombre(s)").fill("Rosa María");
    await page.getByLabel(/Clave de elector/).fill(claveElectorDePrueba());
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await page.waitForURL(/\/rutas$/);
    await expect(page.getByText("Rosa María Hernández")).toBeVisible();

    const despues = await prisma.enlaceCasilla.findUnique({ where: { casillaId } });
    expect(despues).not.toBeNull();
    // El orden real de la ruta (cuándo se visitó por primera vez) no debe
    // moverse solo porque se corrigió un dato — ver el comentario en
    // actions/enlaces.ts.
    expect(despues!.capturadoEn.getTime()).toBe(antes!.capturadoEn.getTime());
    expect(despues!.updatedAt.getTime()).toBeGreaterThan(antes!.updatedAt.getTime());
  });

  // --- Dashboard del RG: refleja sus propios enlaces, no RC ni suplentes ---

  let casillaA = "";
  let casillaB = "";

  test("preparación: 2 casillas más de prueba en el distrito del RG", async ({ page }) => {
    const a = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS");
    casillaA = a.casillaId;
    const b = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS", true);
    casillaB = b.casillaId;
  });

  test("capturar RC propietario (Admin) en casillaA no altera el dashboard del RG", async ({
    page,
  }) => {
    const antes = await statsEsperadasDeRuta();

    // OJO: cada test() recibe su propio `page` (contexto nuevo, sin
    // cookies) aunque esté en el mismo describe.serial — la sesión de
    // Admin general del test anterior NO se hereda aquí. Hay que volver a
    // iniciar sesión explícitamente.
    await login(page, CREDENCIALES.adminGeneral);
    await page.goto(`/casillas/${casillaA}`);
    await page.getByRole("link", { name: "Capturar" }).first().click();
    await page.waitForURL(/\/representante\/propietario$/);
    await page.getByLabel("Nombre(s)").fill("Ignacio");
    await page.getByLabel("Apellido paterno").fill("Torres");
    await page.getByLabel("Clave de elector").fill(claveElectorDePrueba());
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");
    await page.getByLabel("Teléfono", { exact: true }).fill("4441112233");
    await page.getByLabel(/quién propone \/ recomienda/i).fill("Nueva Alianza");
    await page.getByLabel("Teléfono de quién propone").fill("4441112244");
    await page.getByRole("button", { name: "Guardar representante" }).click();
    await page.waitForURL(new RegExp(`/casillas/${casillaA}$`));

    // El RC capturado no debe cambiar ni el total ni los enlaces capturados
    // del RG — son tablas y conteos completamente independientes.
    const despues = await statsEsperadasDeRuta();
    expect(despues).toEqual(antes);
  });

  test("el dashboard del RG NO muestra las etiquetas de RC/suplente", async ({ page }) => {
    await login(page, CREDENCIALES.rg);
    await expect(page.getByText("Avance de captura (RC propietario + suplente)")).toHaveCount(0);
    await expect(page.getByText("Con propietario capturado")).toHaveCount(0);
    await expect(page.getByText("Con suplente capturado")).toHaveCount(0);
    await expect(page.getByText("Avance de tu ruta (enlaces capturados)")).toBeVisible();
  });

  test("el dashboard del RG arranca con el conteo correcto (BD == UI)", async ({ page }) => {
    const esperado = await statsEsperadasDeRuta();

    await login(page, CREDENCIALES.rg);
    await expect(page.getByText(`${esperado.porcentaje}%`)).toBeVisible();
    await expect(
      page.getByText(`${esperado.capturadas} de ${esperado.total} casillas con enlace`)
    ).toBeVisible();
    // Las dos tarjetas chicas: total y capturados.
    const tarjetaTotal = page.locator("p", { hasText: "Casillas en tu alcance" }).locator("..");
    await expect(tarjetaTotal.getByText(String(esperado.total), { exact: true })).toBeVisible();
    const tarjetaCapturadas = page.locator("p", { hasText: "Enlaces capturados" }).locator("..");
    await expect(
      tarjetaCapturadas.getByText(String(esperado.capturadas), { exact: true })
    ).toBeVisible();
  });

  test("capturar el enlace de casillaA incrementa el dashboard del RG en +1", async ({ page }) => {
    const antes = await statsEsperadasDeRuta();

    await login(page, CREDENCIALES.rg);
    await capturarEnlace(page, casillaA, {
      nombre: "Norma",
      apellidoPaterno: "Reyes",
      telefono: "4441112233",
    });

    const despues = await statsEsperadasDeRuta();
    expect(despues.total).toBe(antes.total); // capturar un enlace no crea casillas nuevas
    expect(despues.capturadas).toBe(antes.capturadas + 1);

    await page.goto("/dashboard");
    await expect(
      page.getByText(`${despues.capturadas} de ${despues.total} casillas con enlace`)
    ).toBeVisible();
    await expect(page.getByText(`${despues.porcentaje}%`)).toBeVisible();
  });

  test("capturar el enlace de casillaB incrementa otra vez, y editar casillaA no lo altera", async ({
    page,
  }) => {
    const antes = await statsEsperadasDeRuta();

    await login(page, CREDENCIALES.rg);
    await capturarEnlace(page, casillaB, {
      nombre: "Édgar",
      apellidoPaterno: "Salas",
      telefono: "4445556677",
    });

    let despues = await statsEsperadasDeRuta();
    expect(despues.capturadas).toBe(antes.capturadas + 1);

    // Editar un enlace YA capturado (casillaA) no debe sumar otra cuenta.
    await capturarEnlace(page, casillaA, {
      nombre: "Norma Edición",
      apellidoPaterno: "Reyes",
      telefono: "4441112233",
    });
    despues = await statsEsperadasDeRuta();
    expect(despues.capturadas).toBe(antes.capturadas + 1); // sin cambio extra

    await page.goto("/dashboard");
    await expect(
      page.getByText(`${despues.capturadas} de ${despues.total} casillas con enlace`)
    ).toBeVisible();
  });

  test("Admin general sigue viendo su propio dashboard basado en RC, sin cambios", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.adminGeneral);
    await expect(page.getByText("Avance de captura (RC propietario + suplente)")).toBeVisible();
    await expect(page.getByText("Con propietario capturado")).toBeVisible();
    await expect(page.getByText("Con suplente capturado")).toBeVisible();
    await expect(page.getByText("Avance de tu ruta (enlaces capturados)")).toHaveCount(0);
  });

  // --- Orden no secuencial, validaciones y edición ---

  let casillaUno = "";
  let casillaDos = "";
  let casillaTres = "";
  let seccionUno = 0;
  let seccionDos = 0;
  let seccionTres = 0;

  test("preparación: 3 casillas más de prueba en el distrito del RG", async ({ page }) => {
    const uno = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS");
    casillaUno = uno.casillaId;
    seccionUno = uno.seccion;
    const dos = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS", true);
    casillaDos = dos.casillaId;
    seccionDos = dos.seccion;
    const tres = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS", true);
    casillaTres = tres.casillaId;
    seccionTres = tres.seccion;
  });

  test("las rutas capturadas se muestran en el orden real de captura, cada una como su propia tarjeta", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.rg);

    // Captura deliberadamente en un orden distinto al de creación/sección:
    // Tres, luego Uno, luego Dos. Cada captura va sola (una casilla por
    // llamada a /rutas/[casillaId]), así que cada una es su propia ruta de
    // 1 casilla, no un grupo compartido con las otras dos.
    await capturarEnlace(page, casillaTres, {
      nombre: "Primero",
      apellidoPaterno: "EnCapturarse",
      telefono: "4440000001",
    });
    await capturarEnlace(page, casillaUno, {
      nombre: "Segundo",
      apellidoPaterno: "EnCapturarse",
      telefono: "4440000002",
    });
    await capturarEnlace(page, casillaDos, {
      nombre: "Tercero",
      apellidoPaterno: "EnCapturarse",
      telefono: "4440000003",
    });

    await page.goto("/rutas");

    // Cada captura aparece como su propia tarjeta "Ruta de ...", de 1 sola casilla.
    for (const nombre of ["Primero EnCapturarse", "Segundo EnCapturarse", "Tercero EnCapturarse"]) {
      const tarjeta = page.locator("div", { hasText: `Ruta de ${nombre}` }).last();
      await expect(tarjeta.getByText("1 casilla", { exact: true })).toBeVisible();
    }

    // Y aparecen en el orden real de captura (Tres, Uno, Dos) — no en el
    // orden de creación/sección (Uno, Dos, Tres) ni el alfabético.
    const contenido = await page.locator("main").innerText();
    const posTres = contenido.indexOf(`Sección ${seccionTres}`);
    const posUno = contenido.indexOf(`Sección ${seccionUno}`);
    const posDos = contenido.indexOf(`Sección ${seccionDos}`);
    expect(posTres).toBeGreaterThan(-1);
    expect(posUno).toBeGreaterThan(posTres);
    expect(posDos).toBeGreaterThan(posUno);
  });

  test("un teléfono inválido se rechaza sin guardar el enlace", async ({ page }) => {
    const antes = await prisma.enlaceCasilla.findUniqueOrThrow({
      where: { casillaId: casillaTres },
    });
    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaTres}`); // ya capturada, se intenta editar con datos malos
    await page.getByLabel("Teléfono").fill("123"); // menos de 10 dígitos
    await page.getByLabel(/Clave de elector/).fill(claveElectorDePrueba());
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await expect(page.getByText(/El teléfono debe tener 10 dígitos/)).toBeVisible();
    // Una casilla ya capturada abre /rutas/editar/[rutaId]; lo que importa
    // es que no regresó a /rutas ni cambió nada en BD.
    await expect(page).not.toHaveURL(/\/rutas$/);
    const despues = await prisma.enlaceCasilla.findUniqueOrThrow({
      where: { casillaId: casillaTres },
    });
    expect(despues.telefono).toBe(antes.telefono);
    expect(despues.updatedAt.getTime()).toBe(antes.updatedAt.getTime());
  });

  test("una clave de elector con formato inválido se rechaza", async ({ page }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaTres}`);
    await page.getByLabel(/Clave de elector/).fill("ABC-123/XYZ"); // solo se admiten letras y números
    await page.getByLabel("Teléfono").fill("4441234567");
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await expect(
      page.getByText(/La clave de elector solo admite letras y números/)
    ).toBeVisible();
  });

  test("editar un enlace capturado prellena sus datos, incluida la clave de elector", async ({
    page,
  }) => {
    // Decisión de producto: la clave se muestra descifrada al editar para
    // poder corregirla sin volver a teclearla (ver CLAUDE.md, "Sensitive data").
    const enlace = await prisma.enlaceCasilla.findUniqueOrThrow({
      where: { casillaId: casillaTres },
      select: { claveElectorCifrada: true },
    });
    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaTres}`);
    await expect(page.getByLabel("Nombre(s)")).toHaveValue("PRIMERO");
    await expect(page.getByLabel(/Clave de elector/)).toHaveValue(
      decryptField(enlace.claveElectorCifrada)
    );
  });

  // --- Captura encadenada: una persona, varias casillas, un solo guardado ---

  let casillaCadenaA = "";
  let casillaCadenaB = "";
  let seccionCadenaA = 0;
  let seccionCadenaB = 0;

  test("preparación: 2 casillas más para la captura encadenada", async ({ page }) => {
    const a = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS");
    casillaCadenaA = a.casillaId;
    seccionCadenaA = a.seccion;
    const b = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS", true);
    casillaCadenaB = b.casillaId;
    seccionCadenaB = b.seccion;
  });

  test("el RG encadena 2 casillas en /rutas/nueva y las guarda con un solo botón", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto("/rutas/nueva");

    await page.getByLabel("Nombre(s)").fill("Beatriz");
    await page.getByLabel("Apellido paterno").fill("Cadena");
    await page.getByLabel(/Clave de elector/).fill(claveElectorDePrueba());
    await page.getByLabel("Teléfono").fill("4442223344");
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");

    // Buscar por sección y agregar la primera casilla.
    await page.getByLabel(/Agregar casilla/).fill(String(seccionCadenaA));
    await page
      .getByRole("button", { name: `Agregar casilla sección ${seccionCadenaA}` })
      .click();

    // Buscar la segunda por su sección exacta — igual que arriba. Buscar
    // por nombre de municipio ("SALINAS") NO sirve aquí: es un municipio
    // real del catálogo con muchas más de 8 casillas reales (todas con
    // sección mucho menor a las ~90000-98999 que usa seccionDePrueba()),
    // así que el límite de 8 resultados del buscador nunca alcanza a
    // devolver una casilla de prueba al ordenar por sección ascendente.
    await page.getByLabel(/Agregar casilla/).fill(String(seccionCadenaB));
    await page
      .getByRole("button", { name: `Agregar casilla sección ${seccionCadenaB}` })
      .click();

    await expect(page.getByText("Casillas de esta ruta (2)")).toBeVisible();

    await page.getByRole("button", { name: GUARDAR_RUTA }).click();
    await page.waitForURL(/\/rutas$/);

    const enlaceA = await prisma.enlaceCasilla.findUnique({
      where: { casillaId: casillaCadenaA },
    });
    const enlaceB = await prisma.enlaceCasilla.findUnique({
      where: { casillaId: casillaCadenaB },
    });
    expect(enlaceA?.nombre).toBe("BEATRIZ");
    expect(enlaceB?.nombre).toBe("BEATRIZ");
    expect(enlaceA?.telefono).toBe("4442223344");
    expect(enlaceB?.telefono).toBe("4442223344");
    // Las dos casillas quedaron en la MISMA ruta (mismo rutaId) — por eso
    // se ven juntas en una sola tarjeta en /rutas, en vez de dos aparte.
    expect(enlaceA?.rutaId).toBe(enlaceB?.rutaId);

    // OJO: "div", {hasText} + .last() no sirve aquí — el CardHeader interno
    // (que solo trae el título, no las secciones) también matchea hasText y
    // queda DESPUÉS del Card exterior en orden de documento, así que
    // .last() lo agarra a él en vez de la tarjeta completa. `.border-l-4`
    // es la clase que solo tiene el Card exterior de TarjetaRuta (ver
    // src/app/(app)/rutas/page.tsx), así que la identifica sin ambigüedad.
    const tarjeta = page.locator("div.border-l-4", { hasText: "Ruta de Beatriz Cadena" });
    await expect(tarjeta.getByText("2 casillas", { exact: true })).toBeVisible();
    await expect(tarjeta.getByText(`Sección ${seccionCadenaA}`)).toBeVisible();
    await expect(tarjeta.getByText(`Sección ${seccionCadenaB}`)).toBeVisible();
  });

  let casillaCadenaC = "";
  let casillaCadenaD = "";
  let seccionCadenaC = 0;
  let seccionCadenaD = 0;

  test("preparación: 2 casillas más para probar quitar una de la cadena", async ({ page }) => {
    const c = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS");
    casillaCadenaC = c.casillaId;
    seccionCadenaC = c.seccion;
    const d = await crearCasillaDePrueba(page, DISTRITO_RG, "SALINAS", true);
    casillaCadenaD = d.casillaId;
    seccionCadenaD = d.seccion;
  });

  test("quitar una casilla de la cadena con el botón de menos evita que se guarde", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto("/rutas/nueva");

    await page.getByLabel("Nombre(s)").fill("Sergio");
    await page.getByLabel("Apellido paterno").fill("SoloUno");
    await page.getByLabel(/Clave de elector/).fill(claveElectorDePrueba());
    await page.getByLabel("Teléfono").fill("4445554433");
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");

    await page.getByLabel(/Agregar casilla/).fill(String(seccionCadenaC));
    await page
      .getByRole("button", { name: `Agregar casilla sección ${seccionCadenaC}` })
      .click();
    await page.getByLabel(/Agregar casilla/).fill(String(seccionCadenaD));
    await page
      .getByRole("button", { name: `Agregar casilla sección ${seccionCadenaD}` })
      .click();
    await expect(page.getByText("Casillas de esta ruta (2)")).toBeVisible();

    await page
      .getByRole("button", { name: `Quitar casilla sección ${seccionCadenaD}` })
      .click();
    await expect(page.getByText("Casillas de esta ruta (1)")).toBeVisible();

    await page.getByRole("button", { name: GUARDAR_RUTA }).click();
    await page.waitForURL(/\/rutas$/);

    const enlaceC = await prisma.enlaceCasilla.findUnique({
      where: { casillaId: casillaCadenaC },
    });
    const enlaceD = await prisma.enlaceCasilla.findUnique({
      where: { casillaId: casillaCadenaD },
    });
    expect(enlaceC?.nombre).toBe("SERGIO");
    expect(enlaceD).toBeNull();

    // Solo quedó una casilla en la ruta guardada — su tarjeta lo refleja.
    // Ver la nota sobre .border-l-4 en la prueba de "Beatriz Cadena" arriba.
    const tarjeta = page.locator("div.border-l-4", { hasText: "Ruta de Sergio SoloUno" });
    await expect(tarjeta.getByText("1 casilla", { exact: true })).toBeVisible();
  });

  test("el botón de Guardar ruta está deshabilitado si no se ha agregado ninguna casilla", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto("/rutas/nueva");
    await expect(page.getByRole("button", { name: GUARDAR_RUTA })).toBeDisabled();
  });
});

test.describe("Acceso al módulo de Rutas por rol y localidad", () => {
  test("el RG no ve ni puede capturar una casilla fuera de su distrito", async ({ page }) => {
    const casillaDistrito4 = await prisma.casilla.findFirst({
      where: { distritoLocal: "4. SAN LUIS POTOSI" },
    });
    expect(casillaDistrito4).toBeTruthy();

    await login(page, CREDENCIALES.rg);
    await page.goto("/rutas");
    await expect(page.getByText(`Sección ${casillaDistrito4!.seccion}`)).toHaveCount(0);

    await page.goto(`/rutas/${casillaDistrito4!.id}`);
    await expect(page.getByLabel("Nombre(s)")).toHaveCount(0);
  });

  test("Admin general también puede usar el módulo de Rutas, sin restricción de distrito", async ({
    page,
  }) => {
    // crearCasillaDePrueba deja la sesión de Admin de casillas iniciada en
    // `page`; /login con una sesión activa solo redirige a /dashboard, así
    // que se borran las cookies antes de entrar como Admin general.
    const { casillaId, seccion } = await crearCasillaDePrueba(page, "1. MATEHUALA", "AHUALULCO");
    await page.context().clearCookies();
    await login(page, CREDENCIALES.adminGeneral);

    await page.goto("/rutas");
    await expect(page.getByText(`Sección ${seccion}`)).toBeVisible();

    await page.goto(`/rutas/${casillaId}`);
    await page.getByLabel("Nombre(s)").fill("Luis");
    await page.getByLabel("Apellido paterno").fill("Ramírez");
    await page.getByLabel(/Clave de elector/).fill(claveElectorDePrueba());
    await page.getByLabel("Teléfono").fill("4449876543");
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await page.waitForURL(/\/rutas$/);
    await expect(page.getByText("Luis Ramírez")).toBeVisible();
  });

  test("Admin de casillas no tiene acceso al módulo de Rutas", async ({ page }) => {
    await login(page, CREDENCIALES.adminCasillas);
    await page.goto("/rutas");
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("Capturador no tiene acceso al módulo de Rutas", async ({ page }) => {
    await login(page, CREDENCIALES.capturadorDistrito12);
    await page.goto("/rutas");
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test('el menú de navegación solo muestra "Rutas" a Admin general y RG', async ({ page }) => {
    await login(page, CREDENCIALES.capturadorDistrito12);
    await expect(page.getByRole("link", { name: "Rutas" })).toHaveCount(0);
  });

  test("Admin general ve el buscador de distrito local en /rutas", async ({ page }) => {
    await login(page, CREDENCIALES.adminGeneral);
    await page.goto("/rutas");
    await expect(page.getByRole("combobox", { name: "Distrito local" })).toBeVisible();
  });

  test("el RG NO ve el buscador de distrito local en /rutas (ya está acotado al suyo)", async ({
    page,
  }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto("/rutas");
    await expect(page.getByRole("combobox", { name: "Distrito local" })).toHaveCount(0);
  });
});

/**
 * Una misma clave de elector no puede quedar a nombre de dos personas
 * distintas (error real en Matehuala: el reporte de RG juntaba a dos RG en
 * uno). Datos preparados directo en BD para no depender de la cadena
 * serial de arriba.
 */
test.describe.serial("Rutas: clave de elector repetida con otra persona", () => {
  const clave = claveElectorDePrueba();
  const casillaIds: string[] = [];

  test.beforeAll(async () => {
    const municipio = (
      await prisma.casilla.findFirstOrThrow({ where: { distritoLocal: DISTRITO_RG } })
    ).municipio;
    for (const nombre of ["OTRAPERSONA", "LIBRE"]) {
      const casilla = await prisma.casilla.create({
        data: {
          distritoLocal: DISTRITO_RG,
          municipio,
          seccion: seccionDePrueba(),
          tipoCasilla: "B",
          domicilio: "Calle de prueba rutas",
          coloniaLocalidad: MARCADOR,
          ubicacion: "Ubicación de prueba rutas",
          ...(nombre === "OTRAPERSONA"
            ? {
                enlace: {
                  create: {
                    casa: "C26",
                    nombre,
                    apellidoPaterno: "PRUEBA",
                    claveElectorCifrada: encryptField(clave),
                    telefono: "4440000099",
                    rutaId: `ruta-clave-${Date.now()}`,
                  },
                },
              }
            : {}),
        },
      });
      casillaIds.push(casilla.id);
    }
  });

  test.afterAll(async () => {
    await prisma.casilla.deleteMany({ where: { id: { in: casillaIds } } });
  });

  test("se rechaza capturar a otra persona con esa clave", async ({ page }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaIds[1]}`);
    await page.getByLabel("Nombre(s)").fill("Distinta");
    await page.getByLabel("Apellido paterno").fill("Persona");
    await page.getByLabel(/Clave de elector/).fill(clave);
    await page.getByLabel("Teléfono").fill("4441234567");
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await expect(page.getByText(/ya está registrada para OTRA persona/)).toBeVisible();
    expect(await prisma.enlaceCasilla.count({ where: { casillaId: casillaIds[1] } })).toBe(0);
  });

  test("la misma persona con un error de dedo en el nombre NO se toma como otra", async ({
    page,
  }) => {
    // "OTRAPERSONA PRUEVAA" vs "OTRAPERSONA PRUEBA": dos letras de
    // diferencia y otro teléfono → misma persona con error de dedo; no debe
    // bloquearse por "clave de otra persona".
    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaIds[1]}`);
    await page.getByLabel("Nombre(s)").fill("OtraPersona");
    await page.getByLabel("Apellido paterno").fill("Pruevaa");
    await page.getByLabel(/Clave de elector/).fill(clave);
    await page.getByLabel("Teléfono").fill("4441234567");
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await page.waitForURL(/\/rutas$/);
    // Se libera la casilla para la siguiente prueba.
    await prisma.enlaceCasilla.delete({ where: { casillaId: casillaIds[1] } });
  });

  test("la MISMA persona sí puede usar su clave en otra ruta", async ({ page }) => {
    await login(page, CREDENCIALES.rg);
    await page.goto(`/rutas/${casillaIds[1]}`);
    await page.getByLabel("Nombre(s)").fill("otrapersona");
    await page.getByLabel("Apellido paterno").fill("Prueba");
    await page.getByLabel(/Clave de elector/).fill(clave);
    await page.getByLabel("Teléfono").fill("4440000099");
    await page.getByLabel("Correo electrónico").fill("prueba@example.com");
    await page.getByRole("button", { name: GUARDAR_RUTA }).click();

    await page.waitForURL(/\/rutas$/);
    expect(await prisma.enlaceCasilla.count({ where: { casillaId: casillaIds[1] } })).toBe(1);
  });
});
