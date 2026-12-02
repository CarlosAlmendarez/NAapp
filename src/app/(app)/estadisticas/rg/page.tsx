import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ArrowLeft, Info, Printer, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/auth-helpers";
import { CASA_LABEL } from "@/lib/casa";
import { municipiosDisponibles, distritosDisponibles } from "@/lib/casillas-query";
import {
  obtenerResumenRg,
  parsearParamsResumenRg,
  listaRgVisible,
  type FiltrosResumenRg,
  type ParamsResumenRg,
  type ResumenRg,
  type ResultadoResumenRg,
} from "@/lib/resumen-rg";
import { formatTipoCasilla } from "@/lib/tipo-casilla";
import { formatNumero } from "@/lib/utils";
import { ResumenRgControles } from "@/components/estadisticas/resumen-rg-controles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";

export const metadata = { title: "Resumen de RG" };

/**
 * Reporte "Resumen de RG" (solo Admin general): cuántos RG distintos hay y
 * cuántas casillas tiene cada uno, filtrable sobre todo por municipio.
 * Ver src/lib/resumen-rg.ts. Solo lectura.
 */
export default async function ResumenRgPage({
  searchParams,
}: {
  searchParams: Promise<ParamsResumenRg>;
}) {
  const usuario = await requireUser();
  if (usuario.rol !== "ADMIN_GENERAL") {
    redirect("/dashboard");
  }
  const sp = await searchParams;

  const [municipios, distritos] = await Promise.all([
    municipiosDisponibles(usuario),
    distritosDisponibles(usuario),
  ]);

  // Solo se aceptan valores del catálogo (un valor arbitrario en la URL
  // simplemente se ignora).
  const { municipio, distrito, casa, buscar, varias, orden, dir, filtros } =
    parsearParamsResumenRg(sp, municipios, distritos);

  // La vista de impresión recibe exactamente los mismos filtros.
  const paramsImpresion = new URLSearchParams();
  for (const [clave, valor] of Object.entries({ municipio, distrito, casa, buscar })) {
    if (valor) paramsImpresion.set(clave, valor);
  }
  if (varias) paramsImpresion.set("varias", "1");
  paramsImpresion.set("orden", orden);
  paramsImpresion.set("dir", dir);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Resumen de RG</h1>
          <p className="text-sm text-muted-foreground">
            Cuántos RG hay y cuántas casillas tiene cada uno
            {municipio ? ` · ${municipio}` : " · todo el estado"}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={`/imprimir/rg?${paramsImpresion.toString()}`} target="_blank" rel="noopener">
              <Printer className="h-4 w-4" />
              Vista de impresión
            </a>
          </Button>
          <Button asChild variant="outline">
            <Link href="/estadisticas">
              <ArrowLeft className="h-4 w-4" />
              Estadísticas
            </Link>
          </Button>
        </div>
      </div>

      <ResumenRgControles
        municipios={municipios}
        distritos={distritos}
        municipio={municipio}
        distrito={distrito}
        casa={casa}
        buscar={buscar}
        varias={varias}
        orden={orden}
        dir={dir}
      />

      <Suspense
        key={JSON.stringify({ ...filtros, varias, orden, dir })}
        fallback={
          <Card>
            <CardContent className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Spinner className="h-5 w-5" />
              Calculando el resumen…
            </CardContent>
          </Card>
        }
      >
        <Resumen
          usuario={usuario}
          filtros={filtros}
          varias={varias}
          orden={orden}
          dir={dir}
          municipioSeleccionado={municipio}
        />
      </Suspense>
    </div>
  );
}

async function Resumen({
  usuario,
  filtros,
  varias,
  orden,
  dir,
  municipioSeleccionado,
}: {
  usuario: Awaited<ReturnType<typeof requireUser>>;
  filtros: FiltrosResumenRg;
  varias: boolean;
  orden: "nombre" | "casillas";
  dir: "asc" | "desc";
  municipioSeleccionado: string;
}) {
  const r = await obtenerResumenRg(usuario, filtros);

  const lista = listaRgVisible(r.rgs, { varias, orden, dir });

  return (
    <div className="space-y-6">
      <Tarjetas r={r} />

      {r.rgConClaveRepetida > 0 && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm text-warning"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <b>{formatNumero(r.rgConClaveRepetida)} RG</b> tienen una clave de elector que
            también está capturada para otra persona. Casi siempre es un error de captura:
            revisa sus casillas (marcadas abajo) y corrige la clave desde “Editar ruta”.
          </p>
        </div>
      )}

      {r.rgConNombreVariante > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-secondary/50 p-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <b className="text-foreground">{formatNumero(r.rgConNombreVariante)} RG</b> tienen su
            nombre o teléfono escrito de varias formas en distintas rutas (se cuentan como una sola
            persona). Conviene dejarlo igual, como viene en la INE, desde “Editar ruta”.
          </p>
        </div>
      )}

      {!municipioSeleccionado && r.porMunicipio.length > 1 && (
        <PorMunicipio r={r} />
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            RG {varias ? "con más de una casilla" : ""}
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              ({formatNumero(lista.length)})
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 sm:px-6">
          {lista.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              {r.totalRg === 0
                ? "Aún no hay RG capturados con estos filtros."
                : "Ningún RG coincide con los filtros."}
            </p>
          ) : (
            <div className="divide-y divide-border" data-testid="resumen-rg-lista">
              {lista.map((rg) => (
                <FilaRg key={rg.id} rg={rg} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Tarjeta({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="text-xs font-medium text-muted-foreground">{titulo}</p>
        <p className="text-2xl font-bold text-primary">{valor}</p>
        {detalle && <p className="text-xs text-muted-foreground">{detalle}</p>}
      </CardContent>
    </Card>
  );
}

function Tarjetas({ r }: { r: ResultadoResumenRg }) {
  const promedio = r.totalRg === 0 ? 0 : r.casillasConRg / r.totalRg;
  const porcentaje =
    r.totalCasillas === 0 ? 0 : Math.round((r.casillasConRg / r.totalCasillas) * 100);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tarjeta titulo="RG distintos" valor={formatNumero(r.totalRg)} />
        <Tarjeta
          titulo="Casillas con RG"
          valor={formatNumero(r.casillasConRg)}
          detalle={`de ${formatNumero(r.totalCasillas)} casillas (${porcentaje}%)`}
        />
        <Tarjeta
          titulo="RG con más de una casilla"
          valor={formatNumero(r.rgConVarias)}
          detalle={r.maxCasillas > 1 ? `máximo: ${r.maxCasillas} casillas` : undefined}
        />
        <Tarjeta
          titulo="Promedio de casillas por RG"
          valor={promedio.toLocaleString("es-MX", { maximumFractionDigits: 1 })}
        />
      </div>
      {r.totalRg > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge variant="outline">Con 1 casilla: {formatNumero(r.distribucion.uno)}</Badge>
          <Badge variant="outline">Con 2: {formatNumero(r.distribucion.dos)}</Badge>
          <Badge variant="outline">Con 3: {formatNumero(r.distribucion.tres)}</Badge>
          <Badge variant="outline">Con 4 o más: {formatNumero(r.distribucion.cuatroOMas)}</Badge>
        </div>
      )}
    </div>
  );
}

function PorMunicipio({ r }: { r: ResultadoResumenRg }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Por municipio
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            (toca un municipio para filtrarlo)
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Municipio</TableHead>
                <TableHead className="text-right">RG</TableHead>
                <TableHead className="text-right">Casillas con RG</TableHead>
                <TableHead className="text-right">Casillas</TableHead>
                <TableHead className="text-right">RG con varias</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.porMunicipio.map((m) => (
                <TableRow key={m.municipio}>
                  <TableCell className="font-medium">
                    <Link
                      href={`/estadisticas/rg?municipio=${encodeURIComponent(m.municipio)}`}
                      className="text-primary hover:underline"
                    >
                      {m.municipio}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right">{formatNumero(m.totalRg)}</TableCell>
                  <TableCell className="text-right">{formatNumero(m.casillasConRg)}</TableCell>
                  <TableCell className="text-right">{formatNumero(m.totalCasillas)}</TableCell>
                  <TableCell className="text-right">{formatNumero(m.rgConVarias)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Un RG con casillas en varios municipios cuenta en cada uno de ellos.
        </p>
      </CardContent>
    </Card>
  );
}

function FilaRg({ rg }: { rg: ResumenRg }) {
  return (
    <details className="group py-3">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-sm font-medium text-foreground">{rg.nombre}</p>
          {rg.claveRepetida && (
            <p className="flex items-center gap-1 text-xs font-medium text-warning">
              <TriangleAlert className="h-3.5 w-3.5" />
              Clave de elector repetida con otra persona
            </p>
          )}
          <VariantesCapturadas rg={rg} />
          <p className="text-xs text-muted-foreground">
            Tel. {rg.telefono} · {rg.municipios.join(", ")}
          </p>
          <div className="flex flex-wrap gap-1 pt-0.5">
            {rg.casas.map((c) => (
              <Badge key={c} variant="secondary">
                {CASA_LABEL[c]}
              </Badge>
            ))}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <Badge variant={rg.totalCasillas > 1 ? "default" : "outline"}>
            {rg.totalCasillas} {rg.totalCasillas === 1 ? "casilla" : "casillas"}
          </Badge>
          <p className="mt-1 text-xs text-muted-foreground group-open:hidden">Ver casillas</p>
          <p className="mt-1 hidden text-xs text-muted-foreground group-open:block">Ocultar</p>
        </div>
      </summary>
      <ul className="mt-2 space-y-1 rounded-md bg-secondary/50 p-2 text-xs">
        {rg.casillas.map((c) => (
          <li key={c.id} className="flex flex-wrap justify-between gap-2">
            <Link href={`/casillas/${c.id}`} className="font-medium text-primary hover:underline">
              Sección {c.seccion} · {formatTipoCasilla(c.tipoCasilla)}
            </Link>
            <span className="text-muted-foreground">
              {c.municipio} · {c.distritoLocal} · {CASA_LABEL[c.casa]}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Aviso suave: la misma persona capturada con el nombre/teléfono distinto. */
function VariantesCapturadas({ rg }: { rg: ResumenRg }) {
  if (rg.nombresCapturados.length === 0 && rg.telefonosCapturados.length === 0) return null;
  return (
    <div className="flex items-start gap-1 text-xs text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div>
        {rg.nombresCapturados.length > 0 && (
          <p>Nombre escrito de varias formas: {rg.nombresCapturados.join(" / ")}</p>
        )}
        {rg.telefonosCapturados.length > 0 && (
          <p>Teléfono capturado de varias formas: {rg.telefonosCapturados.join(" / ")}</p>
        )}
      </div>
    </div>
  );
}
