import { test, expect } from "@playwright/test";
import { encryptField } from "../src/lib/crypto";
import { login, CREDENCIALES, prisma, seccionDePrueba, claveElectorDePrueba } from "./helpers";

/**
 * Reporte "Resumen de RG" (/estadisticas/rg): agrupa los enlaces de Rutas
 * por persona (clave de elector + nombre) aunque estén en rutas distintas,
 * y se filtra por municipio. Si dos personas distintas quedaron con la
 * misma clave (error de captura, caso real de Matehuala) NO se juntan:
 * salen por separado y marcadas. Incluye la vista de impresión. El bloqueo para los demás roles está en
 * rbac-restricted-pages.spec.ts.
 */

const sufijo = `${Date.now()}`;
const NOMBRE_A = `PRUEBARGA${sufijo}`;
const NOMBRE_B = `PRUEBARGB${sufijo}`;
const NOMBRE_C = `PRUEBARGC${sufijo}`;
const casillaIds: string[] = [];
let municipio = "";

test.beforeAll(async () => {
  const m = await prisma.municipio.findFirstOrThrow({ orderBy: { nombre: "asc" } });
  municipio = m.nombre;
  const distrito = await prisma.distritoLocal.findFirstOrThrow({ orderBy: { nombre: "asc" } });

  const claveA = encryptField(claveElectorDePrueba());
  const claveB = encryptField(claveElectorDePrueba());
  // RG A: dos casillas en dos rutas distintas; RG B: una casilla; RG C:
  // otra persona capturada por error con la MISMA clave que B.
  const enlaces = [
    { nombre: NOMBRE_A, clave: claveA, rutaId: `ruta-a1-${sufijo}` },
    { nombre: NOMBRE_A, clave: claveA, rutaId: `ruta-a2-${sufijo}` },
    { nombre: NOMBRE_B, clave: claveB, rutaId: `ruta-b-${sufijo}` },
    { nombre: NOMBRE_C, clave: claveB, rutaId: `ruta-c-${sufijo}` },
  ];
  for (const e of enlaces) {
    const casilla = await prisma.casilla.create({
      data: {
        distritoLocal: distrito.nombre,
        municipio,
        seccion: seccionDePrueba(),
        tipoCasilla: "B",
        domicilio: "Domicilio de prueba",
        coloniaLocalidad: "Colonia de prueba",
        ubicacion: "Ubicación de prueba",
        enlace: {
          create: {
            casa: "C26",
            nombre: e.nombre,
            apellidoPaterno: "PRUEBA",
            claveElectorCifrada: e.clave,
            telefono: "4440000000",
            rutaId: e.rutaId,
          },
        },
      },
    });
    casillaIds.push(casilla.id);
  }
});

test.afterAll(async () => {
  await prisma.casilla.deleteMany({ where: { id: { in: casillaIds } } });
});

test("Admin general ve cuántas casillas tiene cada RG, filtrando por municipio", async ({
  page,
}) => {
  await login(page, CREDENCIALES.adminGeneral);
  await page.goto("/estadisticas");
  await page.getByRole("link", { name: "Resumen de RG" }).click();
  await expect(page.getByRole("heading", { name: "Resumen de RG" })).toBeVisible();

  await page.goto(
    `/estadisticas/rg?municipio=${encodeURIComponent(municipio)}&buscar=${sufijo}`
  );
  const lista = page.getByTestId("resumen-rg-lista");
  await expect(lista.locator("details")).toHaveCount(3);
  await expect(lista.locator("details", { hasText: NOMBRE_A })).toContainText("2 casillas");
  await expect(lista.locator("details", { hasText: NOMBRE_B })).toContainText("1 casilla");
  // B y C comparten clave pero son personas distintas: no se juntan, y
  // ambos quedan marcados; A no.
  await expect(lista.locator("details", { hasText: NOMBRE_C })).toContainText("1 casilla");
  const aviso = "Clave de elector repetida con otra persona";
  await expect(lista.locator("details", { hasText: NOMBRE_B })).toContainText(aviso);
  await expect(lista.locator("details", { hasText: NOMBRE_C })).toContainText(aviso);
  await expect(lista.locator("details", { hasText: NOMBRE_A })).not.toContainText(aviso);

  // "Solo RG con más de una casilla" deja fuera al RG B.
  await page.getByLabel("Solo RG con más de una casilla").check();
  await expect(page).toHaveURL(/varias=1/);
  await expect(lista.locator("details")).toHaveCount(1);
  await expect(lista).toContainText(NOMBRE_A);
});

test("la vista de impresión del Resumen de RG respeta los filtros de la pantalla", async ({
  page,
}) => {
  await login(page, CREDENCIALES.adminGeneral);
  await page.goto(
    `/estadisticas/rg?municipio=${encodeURIComponent(municipio)}&buscar=${sufijo}&varias=1`
  );
  const enlace = page.getByRole("link", { name: "Vista de impresión" });
  const href = await enlace.getAttribute("href");
  expect(href).toContain("/imprimir/rg?");
  expect(href).toContain("varias=1");

  await page.goto(href!);
  await expect(page.getByRole("heading", { name: "Resumen de RG" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Imprimir/ })).toBeVisible();
  const tabla = page.getByTestId("impresion-rg-lista");
  await expect(tabla.locator("tbody tr")).toHaveCount(1);
  await expect(tabla).toContainText(NOMBRE_A);
});
