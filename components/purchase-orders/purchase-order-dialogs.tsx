"use client"

import {
  createSupplier,
  deleteOrder,
  deleteSupplier,
  receiveOrder,
  removeItem,
  sendOrder,
  updateItem,
  updateOrder,
  updateSupplier,
} from "@/app/(app)/purchase-orders/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { formatQty } from "@/lib/stock"

type Supplier = { id: string; name: string; phone: string | null; email: string | null }
type Item = { id: string; medicineName: string; quantity: number; unitCost: number | string | null }

/** Add a supplier, or edit one when `supplier` is given. */
export function SupplierDialog({ supplier }: { supplier?: Supplier }) {
  const editing = !!supplier
  return (
    <FormDialog
      trigger={editing ? "Edit" : "Add supplier"}
      triggerVariant="outline"
      triggerSize="sm"
      title={editing ? `Edit ${supplier.name}` : "Add supplier"}
      submitLabel={editing ? "Save changes" : "Add supplier"}
      action={editing ? updateSupplier.bind(null, supplier.id) : createSupplier}
    >
      {({ id, values }) => {
        const v = values ?? { name: supplier?.name ?? "", phone: supplier?.phone ?? "", email: supplier?.email ?? "" }
        return (
          <>
            <Field>
              <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
              <Input id={`${id}-name`} name="name" required maxLength={150} defaultValue={v.name} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${id}-phone`}>Phone (optional)</FieldLabel>
                <Input id={`${id}-phone`} name="phone" type="tel" maxLength={50} defaultValue={v.phone} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-email`}>Email (optional)</FieldLabel>
                <Input id={`${id}-email`} name="email" type="email" maxLength={150} defaultValue={v.email} />
              </Field>
            </div>
          </>
        )
      }}
    </FormDialog>
  )
}

export function DeleteSupplierDialog({ supplier }: { supplier: { id: string; name: string } }) {
  return (
    <FormDialog
      trigger="Delete"
      triggerVariant="ghost"
      triggerSize="sm"
      title={`Delete ${supplier.name}?`}
      description="Only possible while no purchase order uses this supplier."
      submitLabel="Delete"
      submitVariant="destructive"
      action={() => deleteSupplier(supplier.id)}
    />
  )
}

export function EditOrderDialog({
  order,
  suppliers,
}: {
  order: { id: string; supplierId: string | null; note: string | null }
  suppliers: { id: string; name: string }[]
}) {
  return (
    <FormDialog
      trigger="Edit order"
      triggerVariant="outline"
      title="Edit order"
      submitLabel="Save changes"
      action={updateOrder.bind(null, order.id)}
    >
      {({ id, values }) => {
        const v = values ?? { supplierId: order.supplierId ?? "", note: order.note ?? "" }
        return (
          <>
            <Field>
              <FieldLabel htmlFor={`${id}-supplierId`}>Supplier</FieldLabel>
              <NativeSelect id={`${id}-supplierId`} name="supplierId" defaultValue={v.supplierId} className="w-full">
                <NativeSelectOption value="">No supplier yet</NativeSelectOption>
                {suppliers.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
              <Input id={`${id}-note`} name="note" maxLength={500} defaultValue={v.note} />
            </Field>
          </>
        )
      }}
    </FormDialog>
  )
}

export function EditItemDialog({ orderId, item }: { orderId: string; item: Item }) {
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="outline"
      triggerSize="sm"
      title={`Edit ${item.medicineName}`}
      submitLabel="Save"
      action={updateItem.bind(null, orderId, item.id)}
    >
      {({ id, values }) => {
        const v = values ?? { quantity: String(item.quantity), unitCost: item.unitCost == null ? "" : String(item.unitCost) }
        return (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-quantity`}>Quantity</FieldLabel>
              <Input id={`${id}-quantity`} name="quantity" type="number" required min={1} step={1} defaultValue={v.quantity} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-unitCost`}>Unit cost (optional)</FieldLabel>
              <Input id={`${id}-unitCost`} name="unitCost" type="number" min={0} step={0.01} defaultValue={v.unitCost} />
            </Field>
          </div>
        )
      }}
    </FormDialog>
  )
}

export function RemoveItemDialog({ orderId, item }: { orderId: string; item: Item }) {
  return (
    <FormDialog
      trigger="Remove"
      triggerVariant="ghost"
      triggerSize="sm"
      title={`Remove ${item.medicineName}?`}
      description="It goes back into the replenishment suggestions."
      submitLabel="Remove"
      submitVariant="destructive"
      action={() => removeItem(orderId, item.id)}
    />
  )
}

export function DeleteOrderDialog({ orderId }: { orderId: string }) {
  return (
    <FormDialog
      trigger="Delete order"
      triggerVariant="ghost"
      title="Delete this draft order?"
      description="Its medicines go back into the replenishment suggestions."
      submitLabel="Delete"
      submitVariant="destructive"
      action={() => deleteOrder(orderId)}
    />
  )
}

export function SendOrderDialog({ orderId, disabled }: { orderId: string; disabled: boolean }) {
  return (
    <FormDialog
      trigger="Mark as sent"
      disabled={disabled}
      title="Mark this order as sent?"
      description="Do this once you've placed the order with the supplier. It can't be edited afterwards."
      submitLabel="Mark as sent"
      action={() => sendOrder(orderId)}
    />
  )
}

/** One block per item; quantity starts at what was ordered and may differ (short delivery). */
export function ReceiveOrderDialog({ orderId, items, today }: { orderId: string; items: Item[]; today: string }) {
  return (
    <FormDialog
      trigger="Receive"
      title="Receive order"
      description="Each line becomes a stock batch. All lines are booked together, or none."
      submitLabel="Receive"
      action={receiveOrder.bind(
        null,
        orderId,
        items.map((i) => i.id)
      )}
    >
      {({ id, values: v }) => (
        // ponytail: scrolls inside the dialog; a long order (dozens of lines) would want a table layout
        <div className="-mx-1 flex max-h-[60vh] flex-col gap-6 overflow-y-auto px-1">
          {items.map((item) => {
            const f = (name: string) => `${name}:${item.id}` // field name, also the key in `values`
            const fid = (name: string) => `${id}-${name}-${item.id}`
            return (
              <fieldset key={item.id}>
                <legend className="mb-3 font-medium">
                  {item.medicineName} <span className="font-normal text-muted-foreground">· {formatQty(item.quantity)} ordered</span>
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor={fid("batchNumber")}>Batch number</FieldLabel>
                    <Input id={fid("batchNumber")} name={f("batchNumber")} required maxLength={50} defaultValue={v?.[f("batchNumber")]} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={fid("expiryDate")}>Expiry date</FieldLabel>
                    <Input id={fid("expiryDate")} name={f("expiryDate")} type="date" required min={today} defaultValue={v?.[f("expiryDate")]} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={fid("quantity")}>Quantity received</FieldLabel>
                    <Input
                      id={fid("quantity")}
                      name={f("quantity")}
                      type="number"
                      required
                      min={0.01}
                      step={0.01}
                      defaultValue={v?.[f("quantity")] ?? item.quantity}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={fid("unitCost")}>Unit cost (optional)</FieldLabel>
                    <Input
                      id={fid("unitCost")}
                      name={f("unitCost")}
                      type="number"
                      min={0}
                      step={0.01}
                      defaultValue={v?.[f("unitCost")] ?? (item.unitCost == null ? "" : String(item.unitCost))}
                    />
                  </Field>
                </div>
              </fieldset>
            )
          })}
        </div>
      )}
    </FormDialog>
  )
}
