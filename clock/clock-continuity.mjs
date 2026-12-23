// Candidate policy: accept only small FORWARD corrections attributable to the
// local Windows Time Service. This is not an absolute-time certification.
import { execFileSync } from 'node:child_process'

export function windowsClockEvidence() {
  const query = (after) => {
    if (!Number.isSafeInteger(after) || after < 0) throw new Error('invalid_event_bookmark')
    const script = `
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$head=Get-WinEvent -LogName System -MaxEvents 1
$tail=Get-WinEvent -LogName System -Oldest -MaxEvents 1
$rows=@()
if (${after} -gt 0) {
 $xpath="*[System[(EventRecordID > ${after}) and ((Provider[@Name='Microsoft-Windows-Kernel-General'] and EventID=1) or Provider[@Name='Microsoft-Windows-Time-Service'] or (Provider[@Name='Microsoft-Windows-Eventlog'] and EventID=104))]]"
 try { $events=@(Get-WinEvent -LogName System -FilterXPath $xpath -MaxEvents 129) }
 catch { if($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*'){throw};$events=@() }
 foreach($e in $events){
  $x=[xml]$e.ToXml();$d=@{}
  foreach($v in $x.Event.EventData.Data){if($v.Name -in @('OldTime','NewTime','Reason','ProcessName')){$d[$v.Name]=$v.'#text'}}
  $rows+=@{recordId=[long]$e.RecordId;provider=$e.ProviderName;eventId=$e.Id;at=$e.TimeCreated.ToUniversalTime().ToString('o');pid=[long]$x.Event.System.Execution.ProcessID;data=$d}
 }
}
@{source='windows-system-event-log';newest=[long]$head.RecordId;oldest=[long]$tail.RecordId;events=$rows}|ConvertTo-Json -Depth 6 -Compress
`
    const bytes = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { timeout: 8000, maxBuffer: 256 * 1024, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return JSON.parse(bytes.replace(/^\uFEFF/, ''))
  }
  return { mark: () => query(0).newest, readAfter: query }
}

export function corroboratedForwardCorrection(proof, bookmark, baselineWall, wall, maxCorrectionMs = 5000) {
  if (proof?.source !== 'windows-system-event-log' || !Number.isSafeInteger(bookmark) || bookmark < 1 ||
      !Number.isSafeInteger(proof.newest) || !Number.isSafeInteger(proof.oldest) ||
      proof.newest < bookmark || proof.oldest > bookmark || !Array.isArray(proof.events) || proof.events.length > 128) {
    throw new Error('clock_evidence_unavailable_or_incomplete')
  }
  const seen = new Set()
  for (const e of proof.events) {
    if (!Number.isSafeInteger(e.recordId) || e.recordId <= bookmark || e.recordId > proof.newest || seen.has(e.recordId)) throw new Error('invalid_clock_event_identity')
    seen.add(e.recordId)
    if (e.provider === 'Microsoft-Windows-Eventlog' && e.eventId === 104) throw new Error('clock_evidence_log_cleared')
  }
  const steps = proof.events.filter(e => e.provider === 'Microsoft-Windows-Kernel-General' && e.eventId === 1)
  let sum = 0, driftMs = 0
  const ids = []
  for (const e of steps) {
    const old = Date.parse(e.data?.OldTime), next = Date.parse(e.data?.NewTime), at = Date.parse(e.at)
    const delta = next - old
    // Windows stores fractions below a millisecond. Date.parse truncates them.
    const tick = value => Number((/\.(\d+)/.exec(value)?.[1] ?? '').padEnd(7,'0').slice(3,7))
    if (delta===0 && tick(e.data?.NewTime)<tick(e.data?.OldTime)) throw new Error('unapproved_clock_adjustment')
    if (![old, next, at].every(Number.isFinite) || old < baselineWall || next > wall || delta < 0 || delta > maxCorrectionMs ||
      e.data?.Reason !== '1' || !/\\Windows\\System32\\svchost\.exe$/i.test(e.data?.ProcessName ?? '') ||
      !Number.isSafeInteger(e.pid) || e.pid < 1) throw new Error('unapproved_clock_adjustment')
    const service = proof.events.some(s => s.provider === 'Microsoft-Windows-Time-Service' && [35, 37].includes(s.eventId) &&
      s.pid === e.pid && Number.isFinite(Date.parse(s.at)) && Math.abs(Date.parse(s.at) - at) <= 30_000)
    if (!service) {
      // A previous unsynchronised W32Time tick (event 36) is NOT proof of sync.
      // Leave at most two milliseconds in the ordinary drift residual, only if a
      // later independent confirmed step from this process explains the jump.
      const nearMiss = proof.events.some(s => s.provider === 'Microsoft-Windows-Time-Service' &&
        s.eventId === 36 && s.pid === e.pid && Math.abs(Date.parse(s.at)-at)<=1000)
      const laterSync = steps.some(step => step.pid === e.pid && step.recordId>e.recordId &&
        Date.parse(step.data?.NewTime)>Date.parse(step.data?.OldTime) && Date.parse(step.at)-at>30000 && proof.events.some(s =>
          s.provider==='Microsoft-Windows-Time-Service' && [35,37].includes(s.eventId) &&
          s.pid===step.pid && Math.abs(Date.parse(s.at)-Date.parse(step.at))<=30000))
      if (!nearMiss || !laterSync || delta<=0 || driftMs+delta>2)
        throw new Error('clock_adjustment_without_service_evidence')
      driftMs+=delta
      continue
    }
    sum += delta; ids.push(e.recordId)
  }
  if (!ids.length || sum > maxCorrectionMs) throw new Error('clock_correction_budget_exceeded')
  return { deltaMs: sum, recordIds: ids, driftMs }
}

export class ClockContinuity {
  constructor({ wallNow = Date.now, monoNow = () => Number(process.hrtime.bigint()) / 1e6,
    evidence = process.platform === 'win32' ? windowsClockEvidence() : null, toleranceMs = 2000 } = {}) {
    this.wallNow = wallNow; this.monoNow = monoNow; this.evidence = evidence; this.toleranceMs = toleranceMs
    // A new process takes a new bookmark; it never inherits old monotonic proof.
    try { this.bookmark = evidence?.mark() ?? null } catch { this.bookmark = null }
    this.baseline = { wallMs: Number(wallNow()), monoMs: Number(monoNow()) }
    this.correctionMs = 0; this.proofIds = []
  }
  sample() {
    const pair = { wallMs: Number(this.wallNow()), monoMs: Number(this.monoNow()) }
    const wallElapsed = pair.wallMs - this.baseline.wallMs, monoElapsed = pair.monoMs - this.baseline.monoMs
    const diagnostic = { ...pair, baselineWallMs: this.baseline.wallMs, baselineMonoMs: this.baseline.monoMs,
      wallElapsedMs: wallElapsed, monoElapsedMs: monoElapsed, approvedCorrectionMs: this.correctionMs }
    if (!Number.isSafeInteger(pair.wallMs) || !Number.isFinite(pair.monoMs) || wallElapsed < 0 || monoElapsed < 0) {
      return { trusted: false, reason: 'clock_continuity_lost', pair, diagnostic }
    }
    let residual = wallElapsed - monoElapsed - this.correctionMs
    if (Math.abs(residual) > this.toleranceMs) {
      try {
        const correction = corroboratedForwardCorrection(this.evidence?.readAfter(this.bookmark), this.bookmark, this.baseline.wallMs, pair.wallMs)
        residual = wallElapsed - monoElapsed - correction.deltaMs
        if (Math.abs(residual) > this.toleranceMs) throw new Error('unexplained_clock_difference')
        this.correctionMs = correction.deltaMs; this.proofIds = correction.recordIds
      } catch (error) {
        return { trusted: false, reason: 'clock_continuity_lost', pair, diagnostic: { ...diagnostic, evidenceFailure: String(error.message).slice(0, 240), residualMs: residual } }
      }
    }
    return { trusted: true, reason: null, pair, diagnostic: { ...diagnostic, approvedCorrectionMs: this.correctionMs, residualMs: residual, eventRecordIds: [...this.proofIds] } }
  }
}
