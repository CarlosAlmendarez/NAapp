import "server-only";
import { Prisma, type Casa } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { filtroCasillasPorRol, type UsuarioAutenticado } from "@/lib/auth-helpers";
import { decryptField } from "@/lib/crypto";
import { nombreCompleto } from "@/lib/utils";

/**
 * Reporte "Resumen de RG" (solo Admin general, ver
 * src/app/(app)/estadisticas/rg). El "RG" de una casilla es su enlace de
 * Rutas (EnlaceCasilla), y una misma persona puede ser RG de varias
 * casillas — aunque las haya capturado en rutas distintas. Este reporte
 * agrupa los enlaces por PERSONA para ver cuántos RG distintos hay y
 * cuántas casillas cubre cada uno.
 *
 * La persona se identifica por su clave de elector (descifrada solo aquí,
 * en el servidor, y NUNCA se devuelve ni se usa como id hacia el
 * cliente); si no se pudiera descifrar, se cae a nombre + teléfono. Solo
 * lectura: no toca ningún dato.
 */

export type FiltrosResumenRg = {
  municipio?: string;
  distrito?: string;
  casa?: Casa;
  buscar?: string;
};

export type CasillaDeRg = {
  id: string;
  seccion: number;
  tipoCasilla: string;
  municipio: string;
  distritoLocal: string;
  casa: Casa;
};

export type ResumenRg = {
  /** Id opaco para la UI (id del primer enlace del grupo, no la clave). */
  id: string;
  nombre: string;
  telefono: string;
  totalCasillas: number;
  municipios: string[];
  distritos: string[];
  casas: Casa[];
  casillas: CasillaDeRg[];
};

export type ResumenRgMunicipio = {
  municipio: string;
  totalCasillas: number;
  casillasConRg: number;
  totalRg: number;
  rgConVarias: number;
};

export type ResultadoResumenRg = {
  rgs: ResumenRg[];
  totalCasillas: number;
  casillasConRg: number;
  totalRg: number;
  rgConVarias: number;
  maxCasillas: number;
  /** Cuántos RG tienen 1, 2, 3 y 4 o más casillas. */
  distribucion: { uno: number; dos: number; tres: number; cuatroOMas: number };
  porMunicipio: ResumenRgMunicipio[];
};

function normalizarTexto(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function clavePersona(e: {
  claveElectorCifrada: string;
  nombre: string;
  apellidoPaterno: string;
  apellidoMaterno: string | null;
  telefono: string;
}): string {
  try {
    const clave = decryptField(e.claveElectorCifrada).trim().toUpperCase();
    if (clave) return `clave:${clave}`;
  } catch {
    // Cae al respaldo de abajo.
  }
  return `persona:${normalizarTexto(nombreCompleto(e))}|${e.telefono}`;
}

export async function obtenerResumenRg(
  usuario: UsuarioAutenticado,
  filtros: FiltrosResumenRg
): Promise<ResultadoResumenRg> {
  // Mismo patrón que casillas-query.ts: cláusulas AND independientes.
  const and: Prisma.CasillaWhereInput[] = [filtroCasillasPorRol(usuario)];
  if (filtros.municipio) and.push({ municipio: filtros.municipio });
  if (filtros.distrito) and.push({ distritoLocal: filtros.distrito });
  const whereCasilla: Prisma.CasillaWhereInput = { AND: and };

  const [totalCasillas, enlaces] = await Promise.all([
    prisma.casilla.count({ where: whereCasilla }),
    prisma.enlaceCasilla.findMany({
      where: { casilla: whereCasilla, ...(filtros.casa ? { casa: filtros.casa } : {}) },
      orderBy: [{ capturadoEn: "asc" }, { ordenEnRuta: "asc" }],
      select: {
        id: true,
        casa: true,
        nombre: true,
        apellidoPaterno: true,
        apellidoMaterno: true,
        claveElectorCifrada: true,
        telefono: true,
        casilla: {
          select: {
            id: true,
            seccion: true,
            tipoCasilla: true,
            municipio: true,
            distritoLocal: true,
          },
        },
      },
    }),
  ]);

  type Acc = ResumenRg & { busqueda: string };
  const porPersona = new Map<string, Acc>();

  for (const e of enlaces) {
    const clave = clavePersona(e);
    let rg = porPersona.get(clave);
    if (!rg) {
      rg = {
        id: e.id,
        nombre: nombreCompleto(e),
        telefono: e.telefono,
        totalCasillas: 0,
        municipios: [],
        distritos: [],
        casas: [],
        casillas: [],
        busqueda: "",
      };
      porPersona.set(clave, rg);
    }
    rg.totalCasillas += 1;
    rg.casillas.push({ ...e.casilla, casa: e.casa });
    if (!rg.municipios.includes(e.casilla.municipio)) rg.municipios.push(e.casilla.municipio);
    if (!rg.distritos.includes(e.casilla.distritoLocal)) rg.distritos.push(e.casilla.distritoLocal);
    if (!rg.casas.includes(e.casa)) rg.casas.push(e.casa);
    // Búsqueda por cualquiera de los nombres/teléfonos con que se capturó.
    rg.busqueda += ` ${normalizarTexto(nombreCompleto(e))} ${e.telefono}`;
  }

  let todos = Array.from(porPersona.values());
  if (filtros.buscar) {
    const q = normalizarTexto(filtros.buscar);
    todos = todos.filter((rg) => rg.busqueda.includes(q));
  }

  const rgs: ResumenRg[] = todos.map((rg) => {
    rg.municipios.sort((a, b) => a.localeCompare(b));
    rg.distritos.sort((a, b) => a.localeCompare(b));
    rg.casillas.sort(
      (a, b) =>
        a.municipio.localeCompare(b.municipio) ||
        a.seccion - b.seccion ||
        a.tipoCasilla.localeCompare(b.tipoCasilla)
    );
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { busqueda, ...resto } = rg;
    return resto;
  });

  const distribucion = { uno: 0, dos: 0, tres: 0, cuatroOMas: 0 };
  let maxCasillas = 0;
  let casillasConRg = 0;
  for (const rg of rgs) {
    casillasConRg += rg.totalCasillas;
    maxCasillas = Math.max(maxCasillas, rg.totalCasillas);
    if (rg.totalCasillas === 1) distribucion.uno += 1;
    else if (rg.totalCasillas === 2) distribucion.dos += 1;
    else if (rg.totalCasillas === 3) distribucion.tres += 1;
    else distribucion.cuatroOMas += 1;
  }

  // Desglose por municipio (para elegir el filtro principal). Un RG con
  // casillas en dos municipios cuenta en ambos; "con varias" se evalúa
  // dentro de cada municipio.
  const casillasPorMunicipio = await prisma.casilla.groupBy({
    by: ["municipio"],
    where: whereCasilla,
    _count: { _all: true },
  });
  const municipios = new Map<string, ResumenRgMunicipio>();
  for (const fila of casillasPorMunicipio) {
    municipios.set(fila.municipio, {
      municipio: fila.municipio,
      totalCasillas: fila._count._all,
      casillasConRg: 0,
      totalRg: 0,
      rgConVarias: 0,
    });
  }
  for (const rg of rgs) {
    const conteo = new Map<string, number>();
    for (const c of rg.casillas) conteo.set(c.municipio, (conteo.get(c.municipio) ?? 0) + 1);
    for (const [m, n] of conteo) {
      const fila = municipios.get(m);
      if (!fila) continue;
      fila.casillasConRg += n;
      fila.totalRg += 1;
      if (n > 1) fila.rgConVarias += 1;
    }
  }

  return {
    rgs,
    totalCasillas,
    casillasConRg,
    totalRg: rgs.length,
    rgConVarias: rgs.length - distribucion.uno,
    maxCasillas,
    distribucion,
    porMunicipio: Array.from(municipios.values()).sort((a, b) =>
      a.municipio.localeCompare(b.municipio)
    ),
  };
}
