/**
 * Criterio único para decidir si dos capturas con la MISMA clave de
 * elector son la misma persona (usado por el reporte "Resumen de RG" y por
 * la validación al guardar una ruta en src/actions/enlaces.ts).
 *
 * En la base real, casi todas las claves "repetidas" eran la misma persona
 * con el nombre tecleado distinto en alguna ruta ("ERIKA EDITH" / "EDITHA",
 * "J. SOCORRO" / "J.SOCORRO", "GARCIA" / "GERCIA"), con el mismo teléfono.
 * Solo un caso eran de verdad dos personas (nombre Y teléfono distintos).
 * Por eso, con la misma clave, es la misma persona si:
 *   - coincide el teléfono, o
 *   - el nombre es casi igual (a lo más 2 letras de diferencia, sin contar
 *     acentos, espacios ni signos).
 */

export type DatosPersona = {
  nombre: string;
  apellidoPaterno: string;
  apellidoMaterno?: string | null;
  telefono: string;
};

/** Nombre completo en MAYÚSCULAS, sin acentos y con espacios normalizados. */
export function normalizarTexto(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function nombreCompacto(p: DatosPersona): string {
  return normalizarTexto([p.nombre, p.apellidoPaterno, p.apellidoMaterno].filter(Boolean).join(""))
    .replace(/[^A-Z0-9Ñ]/g, "");
}

function telefonoNormalizado(t: string): string {
  return t.replace(/\D/g, "").slice(-10);
}

/** Distancia de Levenshtein con corte: devuelve `limite + 1` si la rebasa. */
function distancia(a: string, b: string, limite: number): number {
  if (Math.abs(a.length - b.length) > limite) return limite + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const actual = [i];
    let minFila = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(
        prev[j]! + 1,
        actual[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      actual.push(v);
      if (v < minFila) minFila = v;
    }
    if (minFila > limite) return limite + 1;
    prev = actual;
  }
  return prev[b.length]!;
}

const MAX_LETRAS_DIFERENTES = 2;

export function esMismaPersona(a: DatosPersona, b: DatosPersona): boolean {
  const telA = telefonoNormalizado(a.telefono);
  if (telA && telA === telefonoNormalizado(b.telefono)) return true;
  return (
    distancia(nombreCompacto(a), nombreCompacto(b), MAX_LETRAS_DIFERENTES) <=
    MAX_LETRAS_DIFERENTES
  );
}
