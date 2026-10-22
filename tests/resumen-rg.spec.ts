import { test, expect } from "@playwright/test";
import { encryptField } from "../src/lib/crypto";
import { login, CREDENCIALES, prisma, seccionDePrueba, claveElectorDePrueba } from "./helpers";

/**
 * Reporte "Resumen de RG" (/estadisticas/rg): agrupa los enlaces de Rutas
 * por persona (clave de elector) aunque estén en rutas distintas, y se
 * filtra por municipio. El bloqueo para los demás roles está en
 * rbac-restricted-pages.spec.ts.
 */

const sufijo = `${Date.now()}`;
const NOMBRE_A = `PRUEBARGA${sufijo}`;
const NOMBRE_B = `PRUEBARGB${sufijo}`;
const casillaIds: string[] = [];
let municipio = "";

test.beforeAll(async () => {
  const m = await prisma.municipio.findFirstOrThrow({ orderBy: { nombre: "asc" } });
  municipio = m.nombre;
  const distrito = await prisma.distritoLocal.findFirstOrThrow({ orderBy: { nombre: "asc" } });

  const claveA = encryptField(claveElectorDePrueba());
  const claveB = encryptField(claveElectorDePrueba());
  // RG A: dos casillas en dos rutas distintas; RG B: una casilla.
  const enlaces = [
    { nombre: NOMBRE_A, clave: claveA, rutaId: `ruta-a1-${sufijo}` },
    { nombre: NOMBRE_A, clave: claveA, rutaId: `ruta-a2-${sufijo}` },
    { nombre: NOMBRE_B, clave: claveB, rutaId: `ruta-b-${sufijo}` },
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
  await expect(lista.locator("details")).toHaveCount(2);
  await expect(lista.locator("details", { hasText: NOMBRE_A })).toContainText("2 casillas");
  await expect(lista.locator("details", { hasText: NOMBRE_B })).toContainText("1 casilla");

  // "Solo RG con más de una casilla" deja fuera al RG B.
  await page.getByLabel("Solo RG con más de una casilla").check();
  await expect(page).toHaveURL(/varias=1/);
  await expect(lista.locator("details")).toHaveCount(1);
  await expect(lista).toContainText(NOMBRE_A);
});
