import "server-only";
import { Prisma, type Casa } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { filtroCasillasPorRol, type UsuarioAutenticado } from "@/lib/auth-helpers";
import { decryptField } from "@/lib/crypto";
import { nombreCompleto } from "@/lib/utils";
import { esCasa } from "@/lib/casa";
import { esMismaPersona, normalizarTexto, type DatosPersona } from "@/lib/misma-persona";

/**
 * Reporte "Resumen de RG" (solo Admin general, ver
 * src/app/(app)/estadisticas/rg). El "RG" de una casilla es su enlace de
 * Rutas (EnlaceCasilla), y una misma persona puede ser RG de varias
 * casillas — aunque las haya capturado en rutas distintas. Este reporte
 * agrupa los enlaces por PERSONA para ver cuántos RG distintos hay y
 * cuántas casillas cubre cada uno.
 *
 * La persona se identifica por su clave de elector (descifrada solo aquí,
 * en el servidor; NUNCA se devuelve ni se usa como id hacia el cliente);
 * si no se pudiera descifrar, se cae a nombre + teléfono. Dentro de una
 * misma clave se separa a quien claramente es OTRA persona (nombre y
 * teléfono distintos, ver `esMismaPersona` en src/lib/misma-persona.ts):
 *   - Misma clave, otra persona (caso real de Matehuala) → RG separados y
 *     marcados con `claveRepetida` (aviso fuerte: una clave está mal).
 *   - Misma persona con el nombre tecleado distinto en alguna ruta → un
 *     solo RG, con `nombresCapturados` (aviso suave: unificar el nombre).
 * Solo lectura: no toca ningún dato.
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
  /**
   * Su clave de elector está capturada también para OTRA persona (otro
   * nombre): casi seguro un error de captura que hay que corregir desde
   * "Editar ruta".
   */
  claveRepetida: boolean;
  /**
   * Formas distintas en que se capturó el nombre (o el teléfono) de esta
   * misma persona; vacío si siempre se capturó igual. Aviso suave: hay
   * que dejarlo igual en todas sus rutas.
   */
  nombresCapturados: string[];
  telefonosCapturados: string[];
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
  /** Cuántos RG comparten su clave de elector con otra persona. */
  rgConClaveRepetida: number;
  /** Cuántos RG tienen su nombre/teléfono escrito de varias formas. */
  rgConNombreVariante: number;
  /** Cuántos RG tienen 1, 2, 3 y 4 o más casillas. */
  distribucion: { uno: number; dos: number; tres: number; cuatroOMas: number };
  porMunicipio: ResumenRgMunicipio[];
};

export { normalizarTexto };

function descifrarClave(cifrada: string): string | null {
  try {
    return decryptField(cifrada).trim().toUpperCase() || null;
  } catch {
    return null;
  }
}

/** Cuenta cuántas veces aparece cada valor y lo agrega si no estaba. */
function contar(m: Map<string, number>, v: string) {
  m.set(v, (m.get(v) ?? 0) + 1);
}

/** El valor más repetido (en empate, el primero que se capturó). */
function masFrecuente(m: Map<string, number>): string {
  let mejor = "";
  let max = -1;
  for (const [v, n] of m) {
    if (n > max) {
      mejor = v;
      max = n;
    }
  }
  return mejor;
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

  type Acc = Omit<ResumenRg, "nombresCapturados" | "telefonosCapturados"> & {
    busqueda: string;
    clave: string | null;
    /** Capturas ya agrupadas aquí, para comparar con `esMismaPersona`. */
    muestras: DatosPersona[];
    nombres: Map<string, number>;
    telefonos: Map<string, number>;
  };
  const grupos: Acc[] = [];
  const porClave = new Map<string, Acc[]>();
  const sinClave = new Map<string, Acc>();

  for (const e of enlaces) {
    const clave = descifrarClave(e.claveElectorCifrada);
    const nombre = normalizarTexto(nombreCompleto(e));
    let rg: Acc | undefined;
    if (clave) {
      const candidatos = porClave.get(clave) ?? [];
      rg = candidatos.find((g) => g.muestras.some((m) => esMismaPersona(m, e)));
      if (!rg) porClave.set(clave, candidatos);
    } else {
      rg = sinClave.get(`${nombre}|${e.telefono}`);
    }
    if (!rg) {
      rg = {
        id: e.id,
        nombre: "",
        telefono: "",
        totalCasillas: 0,
        municipios: [],
        distritos: [],
        casas: [],
        casillas: [],
        claveRepetida: false,
        busqueda: "",
        clave,
        muestras: [],
        nombres: new Map(),
        telefonos: new Map(),
      };
      grupos.push(rg);
      if (clave) porClave.get(clave)!.push(rg);
      else sinClave.set(`${nombre}|${e.telefono}`, rg);
    }
    rg.totalCasillas += 1;
    rg.casillas.push({ ...e.casilla, casa: e.casa });
    if (!rg.municipios.includes(e.casilla.municipio)) rg.municipios.push(e.casilla.municipio);
    if (!rg.distritos.includes(e.casilla.distritoLocal)) rg.distritos.push(e.casilla.distritoLocal);
    if (!rg.casas.includes(e.casa)) rg.casas.push(e.casa);
    rg.muestras.push(e);
    contar(rg.nombres, nombreCompleto(e));
    contar(rg.telefonos, e.telefono);
    // Búsqueda por cualquiera de los nombres/teléfonos con que se capturó.
    rg.busqueda += ` ${nombre} ${e.telefono}`;
  }

  let todos = grupos;
  for (const rg of todos) {
    // Se muestra la forma del nombre/teléfono más usada.
    rg.nombre = masFrecuente(rg.nombres);
    rg.telefono = masFrecuente(rg.telefonos);
    rg.claveRepetida = rg.clave !== null && (porClave.get(rg.clave)?.length ?? 0) > 1;
  }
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
    const { busqueda, clave, muestras, nombres, telefonos, ...resto } = rg;
    return {
      ...resto,
      nombresCapturados: nombres.size > 1 ? Array.from(nombres.keys()) : [],
      telefonosCapturados: telefonos.size > 1 ? Array.from(telefonos.keys()) : [],
    };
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
    rgConClaveRepetida: rgs.filter((rg) => rg.claveRepetida).length,
    rgConNombreVariante: rgs.filter(
      (rg) => rg.nombresCapturados.length > 0 || rg.telefonosCapturados.length > 0
    ).length,
    distribucion,
    porMunicipio: Array.from(municipios.values()).sort((a, b) =>
      a.municipio.localeCompare(b.municipio)
    ),
  };
}

// ---------------------------------------------------------------------
// Parámetros de la URL compartidos por la pantalla (/estadisticas/rg) y su
// vista de impresión (/imprimir/rg), para que ambas muestren lo mismo.

export type ParamsResumenRg = {
  municipio?: string;
  distrito?: string;
  casa?: string;
  buscar?: string;
  varias?: string;
  orden?: string;
  dir?: string;
};

export type VistaResumenRg = {
  municipio: string;
  distrito: string;
  casa: Casa | "";
  buscar: string;
  varias: boolean;
  orden: "nombre" | "casillas";
  dir: "asc" | "desc";
  filtros: FiltrosResumenRg;
};

/** Valida los parámetros contra el catálogo (lo arbitrario se ignora). */
export function parsearParamsResumenRg(
  sp: ParamsResumenRg,
  municipios: string[],
  distritos: string[]
): VistaResumenRg {
  const municipio = sp.municipio && municipios.includes(sp.municipio) ? sp.municipio : "";
  const distrito = sp.distrito && distritos.includes(sp.distrito) ? sp.distrito : "";
  const casa: Casa | "" = esCasa(sp.casa) ? sp.casa : "";
  const buscar = (sp.buscar ?? "").trim().slice(0, 100);
  const varias = sp.varias === "1";
  const orden = sp.orden === "nombre" ? "nombre" : "casillas";
  const dir: "asc" | "desc" =
    sp.dir === "asc" || sp.dir === "desc" ? sp.dir : orden === "casillas" ? "desc" : "asc";
  return {
    municipio,
    distrito,
    casa,
    buscar,
    varias,
    orden,
    dir,
    filtros: {
      municipio: municipio || undefined,
      distrito: distrito || undefined,
      casa: casa || undefined,
      buscar: buscar || undefined,
    },
  };
}

/** Aplica "solo con más de una casilla" y el orden elegido. */
export function listaRgVisible(
  rgs: ResumenRg[],
  v: Pick<VistaResumenRg, "varias" | "orden" | "dir">
): ResumenRg[] {
  return (v.varias ? rgs.filter((rg) => rg.totalCasillas > 1) : [...rgs]).sort((a, b) => {
    let cmp =
      v.orden === "nombre" ? a.nombre.localeCompare(b.nombre) : a.totalCasillas - b.totalCasillas;
    if (cmp === 0) cmp = a.nombre.localeCompare(b.nombre);
    return v.dir === "asc" ? cmp : -cmp;
  });
}
