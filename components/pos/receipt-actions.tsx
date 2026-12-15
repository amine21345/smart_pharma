"use client"

import { emailReceipt } from "@/app/actions"
import { FormDialog } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

/**
 * Print, Download PDF and Email for the receipt page. PDF = the browser's print dialog ("Save as PDF"),
 * with the page's 80 mm @page styles; the title becomes the suggested file name.
 * ponytail: no server-side PDF library; add one only if a PDF must be produced without a browser.
 */
export function ReceiptActions({ saleId, receiptNumber }: { saleId: string; receiptNumber: number | null }) {
  const downloadPdf = () => {
    const title = document.title
    document.title = `receipt-${receiptNumber ?? saleId}`
    window.addEventListener("afterprint", () => (document.title = title), { once: true })
    window.print()
  }
  return (
    <div className="flex flex-wrap justify-center gap-2 print:hidden">
      <Button type="button" onClick={() => window.print()}>
        Print
      </Button>
      <Button type="button" variant="outline" onClick={downloadPdf} title="Choose “Save as PDF” as the printer">
        Download PDF
      </Button>
      <FormDialog
        trigger="Email receipt"
        triggerVariant="outline"
        title="Email receipt"
        submitLabel="Send"
        action={emailReceipt.bind(null, saleId)}
      >
        {({ id, values }) => (
          <Field>
            <FieldLabel htmlFor={`${id}-to`}>Customer email</FieldLabel>
            <Input id={`${id}-to`} name="to" type="email" required maxLength={254} defaultValue={values?.to} autoFocus />
            <FieldDescription>Used for this email only; the address is not stored.</FieldDescription>
          </Field>
        )}
      </FormDialog>
    </div>
  )
}
