"use client"

import {
  createSupplier,
  createSupplierProduct,
  deleteOrder,
  deleteSupplier,
  deleteSupplierProduct,
  receiveOrder,
  removeItem,
  sendOrder,
  updateItem,
  updateOrder,
  updateSupplier,
  updateSupplierProduct,
} from "@/app/(app)/purchase-orders/actions"
import { PackageSearch, XIcon } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { FormDialog } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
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
      description="Only possible while no purchase order uses this supplier. Its product list goes too."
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
      size="lg"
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
        // ponytail: one block per line in the dialog's own scroll; a long order (dozens of lines) would want a table layout
        <div className="flex flex-col gap-4">
          {items.map((item) => {
            const f = (name: string) => `${name}:${item.id}` // field name, also the key in `values`
            const fid = (name: string) => `${id}-${name}-${item.id}`
            return (
              <fieldset key={item.id} className="rounded-lg border p-4">
                <legend className="-ml-1 px-1 font-medium">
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

type Product = {
  id: string
  medicineId: string
  medicineName: string
  unitPrice: number
  leadTimeDays: number
  minOrderQuantity: number
  packSize: number
  active: boolean
}

/**
 * A supplier's catalog: what it sells, at what price and terms. Replenishment uses the active rows
 * (lead time, pack size, minimum order) and compares suppliers by price. Edits happen in nested dialogs.
 */
export function SupplierProductsDialog({
  supplier,
  products,
  medicines,
  canManage,
}: {
  supplier: { id: string; name: string }
  products: Product[]
  medicines: { id: string; name: string }[]
  canManage: boolean
}) {
  const listed = new Set(products.map((p) => p.medicineId))
  const addable = medicines.filter((m) => !listed.has(m.id))
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>Products ({products.length})</DialogTrigger>
      <DialogContent size="xl" showCloseButton={false}>
        <DialogHeader sticky>
          <DialogClose
            render={<Button type="button" variant="ghost" size="icon-sm" className="absolute top-4 right-4 text-muted-foreground" />}
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogClose>
          <DialogTitle>{supplier.name}: products and prices</DialogTitle>
          <DialogDescription>
            Price per unit. Orders are rounded up to whole packs and to the minimum order. The promised lead time is used until 3
            orders from this supplier have been received, then the measured one.
          </DialogDescription>
        </DialogHeader>
        {products.length === 0 ? (
          <EmptyState icon={PackageSearch} title="No products yet" description={canManage ? "Use “Add product” to list what this supplier sells and at what price." : "An owner or pharmacist lists what this supplier sells."} />
        ) : (
          <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Medicine</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="text-right">Lead time</TableHead>
                  <TableHead className="text-right">Pack</TableHead>
                  <TableHead className="text-right">Min. order</TableHead>
                  {canManage && (
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((p) => (
                  <TableRow key={p.id} className={p.active ? undefined : "text-muted-foreground"}>
                    <TableCell className="font-medium">
                      {p.medicineName}
                      {!p.active && <span className="ml-2 text-xs font-normal">(inactive)</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.unitPrice.toFixed(3)}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.leadTimeDays} d</TableCell>
                    <TableCell className="text-right tabular-nums">{p.packSize}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.minOrderQuantity}</TableCell>
                    {canManage && (
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          <ProductDialog supplierId={supplier.id} product={p} />
                          <FormDialog
                            trigger="Remove"
                            triggerVariant="ghost"
                            triggerSize="sm"
                            title={`Remove ${p.medicineName} from ${supplier.name}?`}
                            submitLabel="Remove"
                            submitVariant="destructive"
                            action={() => deleteSupplierProduct(supplier.id, p.id)}
                          />
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <DialogFooter sticky>
          {canManage && (
            <span className="mr-auto">
              <ProductDialog supplierId={supplier.id} medicines={addable} />
            </span>
          )}
          <DialogClose render={<Button variant="outline" size="sm" />}>Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Add a catalog row (pick the medicine), or edit one when `product` is given. */
function ProductDialog({
  supplierId,
  product,
  medicines = [],
}: {
  supplierId: string
  product?: Product
  medicines?: { id: string; name: string }[]
}) {
  const editing = !!product
  return (
    <FormDialog
      trigger={editing ? "Edit" : "Add product"}
      size="lg"
      triggerVariant="outline"
      triggerSize="sm"
      disabled={!editing && medicines.length === 0}
      title={editing ? `Edit ${product.medicineName}` : "Add product"}
      submitLabel={editing ? "Save changes" : "Add product"}
      action={editing ? updateSupplierProduct.bind(null, supplierId, product.id) : createSupplierProduct.bind(null, supplierId)}
    >
      {({ id, values }) => {
        const v = values ?? {
          medicineId: "",
          unitPrice: product ? String(product.unitPrice) : "",
          leadTimeDays: String(product?.leadTimeDays ?? 7),
          minOrderQuantity: String(product?.minOrderQuantity ?? 1),
          packSize: String(product?.packSize ?? 1),
          active: product && !product.active ? "" : "true",
        }
        return (
          <>
            {!editing && (
              <Field>
                <FieldLabel htmlFor={`${id}-medicineId`}>Medicine</FieldLabel>
                <NativeSelect id={`${id}-medicineId`} name="medicineId" required defaultValue={v.medicineId} className="w-full">
                  <NativeSelectOption value="" disabled>
                    Choose a medicine
                  </NativeSelectOption>
                  {medicines.map((m) => (
                    <NativeSelectOption key={m.id} value={m.id}>
                      {m.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${id}-unitPrice`}>Unit price</FieldLabel>
                <Input id={`${id}-unitPrice`} name="unitPrice" type="number" required min={0} step={0.001} defaultValue={v.unitPrice} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-leadTimeDays`}>Promised lead time (days)</FieldLabel>
                <Input id={`${id}-leadTimeDays`} name="leadTimeDays" type="number" required min={1} max={90} step={1} defaultValue={v.leadTimeDays} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-packSize`}>Pack size (units)</FieldLabel>
                <Input id={`${id}-packSize`} name="packSize" type="number" required min={1} step={1} defaultValue={v.packSize} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-minOrderQuantity`}>Minimum order (units)</FieldLabel>
                <Input id={`${id}-minOrderQuantity`} name="minOrderQuantity" type="number" required min={1} step={1} defaultValue={v.minOrderQuantity} />
              </Field>
            </div>
            <Field orientation="horizontal">
              <input id={`${id}-active`} type="checkbox" name="active" defaultChecked={v.active === "true"} className="size-4" />
              <FieldLabel htmlFor={`${id}-active`}>Active</FieldLabel>
            </Field>
            <FieldDescription>Inactive products are kept, but replenishment doesn’t offer them.</FieldDescription>
          </>
        )
      }}
    </FormDialog>
  )
}
