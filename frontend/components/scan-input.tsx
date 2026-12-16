"use client"

import { Camera } from "lucide-react"
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { GS } from "@/lib/gs1"

// Not in TypeScript's DOM types. Chrome/Edge on Android, macOS and ChromeOS have it; Windows/Linux desktop and Firefox don't.
declare const BarcodeDetector: { new (): { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> } }

const subscribeNever = () => () => {}

/**
 * Keyboard-wedge scanners send the DataMatrix GS separator as Ctrl+], which browsers don't type.
 * Callers append `GS` themselves when this is true.
 */
export const isGsKey = (e: React.KeyboardEvent) => e.ctrlKey && e.key === "]"

/** Camera button, only where the browser has `BarcodeDetector` (and a camera API): hidden elsewhere. */
export function CameraScan({ onScan }: { onScan: (raw: string) => void }) {
  const supported = useSyncExternalStore(subscribeNever, () => "BarcodeDetector" in window && !!navigator.mediaDevices, () => false)
  const [open, setOpen] = useState(false)
  if (!supported) return null
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" variant="outline" size="icon" aria-label="Scan with the camera" />}>
        <Camera />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Scan with the camera</DialogTitle>
          <DialogDescription>Hold the barcode or DataMatrix of the pack in front of the camera.</DialogDescription>
        </DialogHeader>
        <CameraView
          onScan={(raw) => {
            setOpen(false)
            onScan(raw)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function CameraView({ onScan }: { onScan: (raw: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string>()
  const found = useEffectEvent(onScan)
  useEffect(() => {
    let stream: MediaStream | undefined
    let timer = 0
    let stopped = false
    const detector = new BarcodeDetector() // every format the device supports, DataMatrix and EAN included
    const tick = async () => {
      if (stopped || !video.current) return
      const [code] = await detector.detect(video.current).catch(() => [])
      if (stopped) return
      if (code) found(code.rawValue)
      else timer = window.setTimeout(tick, 200)
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" } })
      .then(async (s) => {
        stream = s
        if (stopped || !video.current) return s.getTracks().forEach((t) => t.stop())
        video.current.srcObject = s
        await video.current.play()
        tick()
      })
      .catch(() => !stopped && setError("No camera access. Allow the camera for this site (it needs localhost or https), or use a scanner."))
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])
  if (error) return <p className="text-sm text-destructive">{error}</p>
  return <video ref={video} muted playsInline className="aspect-video w-full rounded-md bg-black object-cover" />
}

export type ScanResult = { ok: string } | { error: string }

/** Sets a named field of the dialog's form (fields are uncontrolled), when there is a value. */
export function setField(form: HTMLFormElement, name: string, value: string | undefined) {
  const el = form.elements.namedItem(name)
  if (value && (el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) el.value = value
}

/**
 * "Scan pack" field at the top of a dialog. A scanner types into it and ends with Enter (or the
 * camera reads a code); `onScan` fills the form and says what it did. The field has no `name`, so it
 * isn't submitted.
 */
export function ScanField({
  id,
  onScan,
  description,
}: {
  id: string
  onScan: (raw: string, form: HTMLFormElement) => ScanResult
  description?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<ScanResult>()
  const scan = (raw: string) => {
    const el = input.current
    if (!raw.trim() || !el?.form) return
    setResult(onScan(raw, el.form))
    el.value = ""
    el.focus()
  }
  return (
    <Field>
      <FieldLabel htmlFor={`${id}-scan`}>Scan pack</FieldLabel>
      <div className="flex gap-2">
        <Input
          ref={input}
          id={`${id}-scan`}
          autoFocus
          autoComplete="off"
          placeholder="Scan the DataMatrix on the pack"
          onKeyDown={(e) => {
            if (isGsKey(e)) {
              e.preventDefault()
              e.currentTarget.value += GS
            } else if (e.key === "Enter") {
              e.preventDefault() // a scan never submits the dialog
              scan(e.currentTarget.value)
            }
          }}
        />
        <CameraScan onScan={scan} />
      </div>
      {result && "error" in result ? (
        <p className="text-sm text-destructive">{result.error}</p>
      ) : (
        (result?.ok ?? description) && <FieldDescription>{result?.ok ?? description}</FieldDescription>
      )}
    </Field>
  )
}
