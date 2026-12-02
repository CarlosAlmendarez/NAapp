import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth-helpers";
import { CASA_LABEL } from "@/lib/casa";
import { municipiosDisponibles, distritosDisponibles } from "@/lib/casillas-query";
import {
  obtenerResumenRg,
  parsearParamsResumenRg,
  listaRgVisible,
  type ParamsResumenRg,
} from "@/lib/resumen-rg";
import { formatTipoCasilla } from "@/lib/tipo-casilla";
import { formatFecha, formatNumero } from "@/lib/utils";
import { BotonImprimir } from "@/components/rutas/boton-imprimir";

export const metadata = { title: "Resumen de RG — Impresión" };

const CSS = `
@page { size: letter; margin: 13mm; }
* { box-sizing: border-box; }
.pv-wrap { background:#e6e6e6; padding: 20px 10px 40px; min-height:100vh; font-family: var(--font-inter), system-ui, sans-serif; }
.pv-bar { width:190mm; max-width:100%; margin:0 auto 12px; display:flex; justify-content:space-between; align-items:center; gap:12px; }
.pv-bar .hint { font-size:12px; color:#444; }
.hoja {
  width:190mm; max-width:100%; margin:0 auto; background:#fff; color:#111;
  padding:12mm; font-size:10.5px; line-height:1.35;
  box-shadow:0 2px 14px rgba(0,0,0,.18);
}
.doc-title { font-size:15px; font-weight:700; margin:0; }
.doc-sub { color:#555; font-size:10px; margin:1mm 0 1mm; }
.doc-filtros { color:#333; font-size:10px; margin:0 0 5mm; }
.resumen { display:grid; grid-template-columns:repeat(4, 1fr); gap:2mm; margin-bottom:3mm; }
.resumen .t { border:1px solid #bbb; border-radius:4px; padding:2mm; }
.resumen .t .l { font-size:9px; color:#555; }
.resumen .t .v { font-size:14px; font-weight:700; }
.resumen .t .d { font-size:8.5px; color:#555; }
.distrib { font-size:9.5px; color:#333; margin-bottom:5mm; }
.aviso { border:1px solid #a8660a; color:#7a4a07; border-radius:4px; padding:2mm; margin-bottom:5mm; font-size:9.5px; }
table { width:100%; border-collapse:collapse; }
th { text-align:left; font-size:9.5px; border-bottom:1.5px solid #333; padding:1.5mm 1.5mm; }
td { vertical-align:top; border-bottom:1px solid #d0d0d0; padding:1.5mm 1.5mm; }
tr { break-inside:avoid; }
td.num, th.num { text-align:right; white-space:nowrap; }
.nombre { font-weight:600; }
.rep { color:#7a4a07; font-size:9px; font-weight:600; }
.var { color:#555; font-size:9px; }
.nota { border:1px solid #bbb; color:#444; border-radius:4px; padding:2mm; margin-bottom:5mm; font-size:9.5px; }
.casillas { font-size:9.5px; color:#333; }
.secc-tit { font-size:12px; font-weight:700; margin:5mm 0 2mm; }
.vacio { color:#999; }
@media print {
  .pv-wrap { background:#fff; padding:0; }
  .pv-bar { display:none; }
  .hoja { width:auto; max-width:none; box-shadow:none; padding:0; }
  thead { display:table-header-group; }
}
`;

/**
 * Vista de impresión del reporte "Resumen de RG" (solo Admin general).
 * Recibe los MISMOS parámetros que /estadisticas/rg, así que imprime
 * exactamente lo que se ve en pantalla. No imprime claves de elector.
 */
export default async function ImprimirResumenRgPage({
  searchParams,
}: {
  searchParams: Promise<ParamsResumenRg>;
}) {
  const usuario = await requireUser();
  if (usuario.rol !== "ADMIN_GENERAL") notFound();

  const sp = await searchParams;
  const [municipios, distritos] = await Promise.all([
    municipiosDisponibles(usuario),
    distritosDisponibles(usuario),
  ]);
  const vista = parsearParamsResumenRg(sp, municipios, distritos);
  const r = await obtenerResumenRg(usuario, vista.filtros);
  const lista = listaRgVisible(r.rgs, vista);

  const filtrosTexto = [
    vista.municipio ? `Municipio: ${vista.municipio}` : "Todos los municipios",
    vista.distrito ? `Distrito local: ${vista.distrito}` : null,
    vista.casa ? CASA_LABEL[vista.casa] : "Ambas casas",
    vista.buscar ? `Búsqueda: “${vista.buscar}”` : null,
    vista.varias ? "Solo RG con más de una casilla" : null,
    `Orden: ${vista.orden === "nombre" ? "nombre" : "nº de casillas"} (${
      vista.dir === "asc" ? "ascendente" : "descendente"
    })`,
  ]
    .filter(Boolean)
    .join(" · ");

  const promedio = r.totalRg === 0 ? 0 : r.casillasConRg / r.totalRg;
  const porcentaje =
    r.totalCasillas === 0 ? 0 : Math.round((r.casillasConRg / r.totalCasillas) * 100);

  return (
    <div className="pv-wrap">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="pv-bar">
        <span className="hint">
          Vista de impresión (tamaño carta). Usa el botón para guardar como PDF.
        </span>
        <BotonImprimir />
      </div>

      <div className="hoja">
        <h1 className="doc-title">Resumen de RG</h1>
        <p className="doc-sub">
          Generado el {formatFecha(new Date())} · {usuario.nombre}
        </p>
        <p className="doc-filtros">{filtrosTexto}</p>

        <div className="resumen">
          <div className="t">
            <p className="l">RG distintos</p>
            <p className="v">{formatNumero(r.totalRg)}</p>
          </div>
          <div className="t">
            <p className="l">Casillas con RG</p>
            <p className="v">{formatNumero(r.casillasConRg)}</p>
            <p className="d">
              de {formatNumero(r.totalCasillas)} casillas ({porcentaje}%)
            </p>
          </div>
          <div className="t">
            <p className="l">RG con más de una casilla</p>
            <p className="v">{formatNumero(r.rgConVarias)}</p>
            {r.maxCasillas > 1 && <p className="d">máximo: {r.maxCasillas} casillas</p>}
          </div>
          <div className="t">
            <p className="l">Promedio de casillas por RG</p>
            <p className="v">
              {promedio.toLocaleString("es-MX", { maximumFractionDigits: 1 })}
            </p>
          </div>
        </div>
        {r.totalRg > 0 && (
          <p className="distrib">
            Con 1 casilla: {formatNumero(r.distribucion.uno)} · Con 2:{" "}
            {formatNumero(r.distribucion.dos)} · Con 3: {formatNumero(r.distribucion.tres)} · Con
            4 o más: {formatNumero(r.distribucion.cuatroOMas)}
          </p>
        )}

        {r.rgConClaveRepetida > 0 && (
          <p className="aviso">
            ⚠ {formatNumero(r.rgConClaveRepetida)} RG tienen una clave de elector que también está
            capturada para otra persona (marcados abajo). Revisar y corregir desde “Editar ruta”.
          </p>
        )}
        {r.rgConNombreVariante > 0 && (
          <p className="nota">
            ⓘ {formatNumero(r.rgConNombreVariante)} RG tienen su nombre o teléfono escrito de varias
            formas en distintas rutas (se cuentan como una sola persona). Conviene unificarlo desde
            “Editar ruta”.
          </p>
        )}

        {!vista.municipio && r.porMunicipio.length > 1 && (
          <>
            <p className="secc-tit">Por municipio</p>
            <table>
              <thead>
                <tr>
                  <th>Municipio</th>
                  <th className="num">RG</th>
                  <th className="num">Casillas con RG</th>
                  <th className="num">Casillas</th>
                  <th className="num">RG con varias</th>
                </tr>
              </thead>
              <tbody>
                {r.porMunicipio.map((m) => (
                  <tr key={m.municipio}>
                    <td>{m.municipio}</td>
                    <td className="num">{formatNumero(m.totalRg)}</td>
                    <td className="num">{formatNumero(m.casillasConRg)}</td>
                    <td className="num">{formatNumero(m.totalCasillas)}</td>
                    <td className="num">{formatNumero(m.rgConVarias)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <p className="secc-tit">
          RG{vista.varias ? " con más de una casilla" : ""} ({formatNumero(lista.length)})
        </p>
        {lista.length === 0 ? (
          <p className="vacio">
            {r.totalRg === 0
              ? "Aún no hay RG capturados con estos filtros."
              : "Ningún RG coincide con los filtros."}
          </p>
        ) : (
          <table data-testid="impresion-rg-lista">
            <thead>
              <tr>
                <th>#</th>
                <th>RG</th>
                <th>Casillas</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((rg, i) => (
                <tr key={rg.id}>
                  <td>{i + 1}</td>
                  <td>
                    <p className="nombre">{rg.nombre}</p>
                    <p>
                      Tel. {rg.telefono} · {rg.casas.map((c) => CASA_LABEL[c]).join(", ")}
                    </p>
                    {rg.claveRepetida && (
                      <p className="rep">⚠ Clave de elector repetida con otra persona</p>
                    )}
                    {rg.nombresCapturados.length > 0 && (
                      <p className="var">
                        ⓘ Nombre escrito de varias formas: {rg.nombresCapturados.join(" / ")}
                      </p>
                    )}
                    {rg.telefonosCapturados.length > 0 && (
                      <p className="var">
                        ⓘ Teléfono capturado de varias formas: {rg.telefonosCapturados.join(" / ")}
                      </p>
                    )}
                  </td>
                  <td className="casillas">
                    {rg.casillas
                      .map(
                        (c) =>
                          `Secc. ${c.seccion} ${formatTipoCasilla(c.tipoCasilla)}` +
                          (vista.municipio ? "" : ` (${c.municipio})`)
                      )
                      .join(" · ")}
                    {rg.distritos.length > 0 && <p>Distrito local: {rg.distritos.join(", ")}</p>}
                  </td>
                  <td className="num">{rg.totalCasillas}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
