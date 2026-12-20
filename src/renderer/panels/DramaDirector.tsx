// Fork addition (2026): the Drama Director panel in the Choreographer (natural-motion); see MODIFICATIONS.md.
/**
 * Drama Director: import a drama script (cast, lines, storyboard shots and,
 * optionally, its set), edit its beats ("Son walk to table at 0.6", one per
 * line; errors listed as you type), and stage it as one performance with a
 * shot per storyboard shot. The report lists the director's notes, its
 * warnings and the motion check of every shot. Re-stage rewrites the
 * drama's own takes.
 */

import { useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { DRAMA_VERBS, parseBeats, validateScript } from '@engine/drama/script'
import type { DramaScript } from '@engine/types'
import { dramaMetricsAsync, type StageDramaResult } from '../drama-store'
import { importDramaAudio } from '../sound/drama-audio' // fork (sound)

/** Kept across remounts, as the Fight Director keeps its script. */
let lastScript: DramaScript | null = null
let lastBeats = ''
let lastResult: StageDramaResult | null = null
let lastDramaId: string | null = null

const MONO = { fontFamily: 'var(--mono, ui-monospace, monospace)', fontSize: 11 }

export function DramaDirector(): JSX.Element {
  const scene = useStore((s) => s.scene())
  const stageDrama = useStore((s) => s.stageDrama)
  const updateDrama = useStore((s) => s.updateDrama)
  const toast = useStore((s) => s.toast)
  const [script, setScriptState] = useState<DramaScript | null>(lastScript)
  const [beats, setBeatsState] = useState(lastBeats)
  const [result, setResultState] = useState<StageDramaResult | null>(lastResult)
  const [dramaId, setDramaIdState] = useState<string | null>(lastDramaId && scene?.dramas?.some((d) => d.id === lastDramaId) ? lastDramaId : null)
  const [problem, setProblem] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const setScript = (s: DramaScript | null): void => {
    lastScript = s
    setScriptState(s)
  }
  const setBeats = (b: string): void => {
    lastBeats = b
    setBeatsState(b)
  }
  const setResult = (r: StageDramaResult | null): void => {
    lastResult = r
    setResultState(r)
  }
  const setDramaId = (id: string | null): void => {
    lastDramaId = id
    setDramaIdState(id)
  }

  // The spots a beat may name: the scene's labelled set pieces and the script's own set.
  const spots = useMemo(() => {
    const own = (scene?.entities ?? []).filter((e) => !e.assetId.startsWith('person.')).map((e) => e.label?.text || e.name)
    return [...new Set([...own, ...(script?.set ?? []).map((p) => p.label)])]
  }, [scene, script])
  const parsed = useMemo(() => (script ? parseBeats(beats, { ...script, beats }, spots) : null), [script, beats, spots])

  const onFile = async (f: File | undefined): Promise<void> => {
    if (!f) return
    try {
      const raw = JSON.parse(await f.text()) as unknown
      const { script: s, errors } = validateScript(raw)
      if (!s) {
        setProblem(errors.join('\n'))
        return
      }
      // Fork (sound): the lines' voice files are copied into the project before staging.
      const { script: imported, warning } = await importDramaAudio(s, useStore.getState().projectFolder, window.blockout.importSound)
      if (warning) toast(`Imported without the voices: ${warning}`, 'info')
      setProblem(null)
      setScript(imported)
      setBeats(s.beats)
      setResult(null)
      setDramaId(null)
    } catch (e) {
      setProblem(`Not a drama script: ${(e as Error).message}`)
    }
  }

  const run = (again: boolean): void => {
    if (!script) return
    try {
      const r = again && dramaId ? updateDrama(dramaId, { ...script, beats }, false) : stageDrama({ script: { ...script, beats }, check: false })
      setResult(r)
      setDramaId(r.dramaId)
      setProblem(null)
      toast(`Drama staged in ${r.shots.length} shots: checking the motion…`, 'info')
      // The motion check runs in slices, so the editor keeps drawing.
      const sc = useStore.getState().scene()
      const doc = sc?.dramas?.find((d) => d.id === r.dramaId)
      if (sc && doc)
        void dramaMetricsAsync(sc, doc).then((metrics) => {
          if (lastResult !== r || lastDramaId !== r.dramaId || useStore.getState().scene() !== sc) return
          // Fork (collide/): the arms the check swung out of their bodies go into the takes.
          useStore.getState().settleDramaSwings(sc, metrics)
          setResult({ ...r, report: { ...r.report, metrics } })
          if (!metrics.length || metrics.some((m) => m.status === 'unavailable')) {
            toast('Motion check incomplete. Review missing shots or actors.', 'info')
            return
          }
          const failing = metrics.filter((m) => !m.pass).length
          toast(failing ? `${failing} of ${metrics.length} shots miss a motion goal.` : 'Every shot passes the motion check.', failing ? 'info' : 'success')
        })
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  return (
    <div className="drama-director">
      <input ref={file} type="file" accept=".json,application/json" data-testid="drama-import" style={{ display: 'none' }} onChange={(e) => void onFile(e.target.files?.[0])} />
      <button className="btn small" style={{ width: '100%', marginBottom: 6 }} onClick={() => file.current?.click()} title="A drama script (JSON): cast, lines, beats, storyboard shots and optionally its set">
        Import JSON…
      </button>
      {!script && <div style={{ fontSize: 11, opacity: 0.75 }}>Import a drama script to stage it. The stage-drama skill writes one from a screenplay, a storyboard and the voices.</div>}
      {script && (
        <>
          <div className="field">
            <label>Cast</label>
            <div style={{ fontSize: 11 }} data-testid="drama-cast">
              {script.cast.map((c) => (
                <div key={c.who}>
                  {c.who} · {c.assetId.replace('person.', '')}
                  {c.build !== undefined ? ` · build ${c.build}` : ''} · {c.posture}
                  {c.seat ? ` on ${c.seat}` : ''}
                </div>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Lines</label>
            <table style={{ ...MONO, width: '100%', borderCollapse: 'collapse' }} data-testid="drama-lines">
              <tbody>
                {script.lines.map((l) => (
                  <tr key={l.id} title={l.text}>
                    <td>{l.id}</td>
                    <td>{l.who}</td>
                    <td>{l.to ? `→ ${l.to}` : ''}</td>
                    <td style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.text}</td>
                    <td>
                      {l.start.toFixed(1)}–{l.end.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="field">
            <label title={DRAMA_VERBS.map((v) => v.grammar).join('\n')}>Beats — one per line: who verb [object] [at t | after L | on L | with L] [quick | slow] [while walking]</label>
            <textarea value={beats} rows={8} spellCheck={false} data-testid="drama-beats" style={{ ...MONO, width: '100%', resize: 'vertical' }} onChange={(e) => setBeats(e.target.value)} />
            {parsed && parsed.errors.length > 0 && (
              <div className="drama-errors" data-testid="drama-errors" style={{ fontSize: 11, color: 'var(--warning, #f5a524)' }}>
                {parsed.errors.map((e) => (
                  <div key={`${e.line}-${e.message}`}>⚠ {e.message}</div>
                ))}
              </div>
            )}
          </div>
          <button className="btn primary" style={{ width: '100%', marginBottom: 6 }} disabled={!parsed || parsed.errors.length > 0} onClick={() => run(false)} data-testid="drama-stage">
            Stage
          </button>
          {dramaId && (
            <button className="btn" style={{ width: '100%', marginBottom: 6 }} disabled={!parsed || parsed.errors.length > 0} onClick={() => run(true)} data-testid="drama-restage">
              Re-stage
            </button>
          )}
          <div style={{ fontSize: 10, opacity: 0.7, marginBottom: 6 }}>Re-stage rewrites this drama&apos;s marks.</div>
        </>
      )}
      {problem && (
        <div style={{ fontSize: 11, color: 'var(--warning, #f5a524)', whiteSpace: 'pre-wrap' }} data-testid="drama-problem">
          {problem}
        </div>
      )}
      {result && (
        <div style={{ fontSize: 11, lineHeight: 1.5 }} data-testid="drama-report">
          {result.report.warnings.map((w) => (
            <div key={w.message} style={{ color: 'var(--warning, #f5a524)' }}>
              ⚠ {w.message}
            </div>
          ))}
          {result.report.metrics.map((m, i) => (
            <div key={m.shotId} style={{ marginTop: 4 }}>
              <strong>{result.shots[i]?.dramaShot ?? m.shotId}</strong>{' '}
              {m.headWarning && <div>{m.headWarning}</div>}
              {m.speech?.filter((v) => v.status === 'quiet').map((v) => <div key={v.line}>{v.line} · no visible accent</div>)}
              {m.framing?.map((v) => <div key={v}>{v}</div>)}
              {m.note && <span>{m.note}</span>}
              {m.metrics.map((x) => (
                <span key={x.id} className={`drama-metric ${x.status}`} title={x.note} style={{ marginRight: 6, color: x.pass ? 'var(--ok, #46a758)' : 'var(--warning, #f5a524)' }}>
                  {x.id} {x.status === 'notApplicable' ? 'n/a' : x.status} ({x.samples})
                </span>
              ))}
            </div>
          ))}
          <details>
            <summary>Notes</summary>
            {result.report.did.map((d) => (
              <div key={d}>{d}</div>
            ))}
          </details>
        </div>
      )}
    </div>
  )
}
