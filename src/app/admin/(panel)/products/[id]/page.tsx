import { ExternalLink } from 'lucide-react'
import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DemoPriceForm } from '@/components/admin/demo-price-form'
import { ImageManager } from '@/components/admin/image-manager'
import { ProductForm } from '@/components/admin/product-form'
import { Card, PageHeader } from '@/components/admin/ui'
import { VariantManager } from '@/components/admin/variant-manager'
import { PRODUCT_STATUS_LABELS, sizeLabel } from '@/lib/catalog'
import { cn } from '@/lib/cn'
import { hasPermission } from '@/lib/roles'
import { requireAdminPage } from '@/server/auth/current'
import { getCatalogOptions, getProductForEdit } from '@/server/queries/admin'
import { db } from '@/server/db'
import { getVisitorPrices } from '@/server/services/demo-prices'
import { cloudinaryConfigured } from '@/server/storage/cloudinary'

export const metadata: Metadata = { title: 'Бараа засах' }

export default async function EditProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [actor, { id }, sp] = await Promise.all([requireAdminPage('/admin/products', 'products.view'), params, searchParams])
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [data, options] = await Promise.all([getProductForEdit(id), getCatalogOptions()])
  if (!data) notFound()
  const { product, colors, variants, images, collectionIds } = data
  const canEdit = hasPermission(actor.role, 'products.edit')
  const canAdjust = hasPermission(actor.role, 'inventory.adjust')
  const demo = actor.role === 'demo'
  const price = (demo ? (await getVisitorPrices(db, actor.visitorKey)).get(product.id) : undefined) ?? product.basePrice
  const cover = images[0]
  return (
    <>
      <PageHeader
        back={{ href: '/admin/products', label: 'Бүтээгдэхүүн' }}
        title={product.name}
        description={`${PRODUCT_STATUS_LABELS[product.status]} · ${variants.length} хувилбар · ${variants.reduce((s, v) => s + v.stock, 0)} ширхэг үлдэгдэл`}
        actions={
          product.status === 'active' ? (
            <Link href={`/products/${product.slug}`} target="_blank" className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-4 text-[15.5px] hover:bg-paper">
              Дэлгүүрт харах <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          ) : undefined
        }
      />
      {sp.created && <p className="mb-4 rounded-lg bg-success-soft px-3 py-2 text-[15px] text-success">Бараа үүслээ. Одоо өнгө, хэмжээ, үлдэгдэл, зургаа нэмээд «Нийтлэгдсэн» болгоно уу.</p>}
      {demo && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <Card>
            <div className="flex gap-4">
              {cover && (
                <span className="relative hidden aspect-[4/5] w-28 shrink-0 self-start overflow-hidden rounded-lg bg-bone sm:block">
                  <Image src={cover.url} alt={cover.alt} fill sizes="112px" className="object-cover" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <DemoPriceForm productId={product.id} slug={product.slug} price={price} />
              </div>
            </div>
          </Card>
          <Card title="Үлдэгдэл">
            <ul className="space-y-4">
              {colors.map((c) => (
                <li key={c.id}>
                  <p className="flex items-center gap-2 text-[16.5px]">
                    <span className="h-4 w-4 rounded border border-black/10" style={{ backgroundColor: c.hex }} /> {c.name}
                  </p>
                  <p className="mt-2 flex flex-wrap gap-2 text-[16.5px]">
                    {variants
                      .filter((v) => v.colorId === c.id)
                      .map((v) => (
                        <span key={v.id} className={cn('rounded-lg px-3 py-1.5', v.stock > 0 ? 'bg-paper-2' : 'bg-danger-soft text-danger')}>
                          {sizeLabel(v.size)}: <strong className="tabular font-medium">{v.stock > 0 ? v.stock : 'дууссан'}</strong>
                        </span>
                      ))}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {demo && <p className="mb-4 text-[16.5px] text-stone-600">Доорх бүх талбарыг өөрийн дэлгүүрт та засна. Энд зөвхөн харна.</p>}
      <div className="space-y-4">
        <Card title="Хувилбар, үнэ, үлдэгдэл" actions={<span className="text-[14px] text-stone-600">Өнгө, хэмжээ бүр тусдаа үлдэгдэлтэй</span>}>
          <VariantManager
            productId={product.id}
            basePrice={product.basePrice}
            colors={colors.map((c) => ({ id: c.id, name: c.name, code: c.code, hex: c.hex }))}
            variants={variants.map((v) => ({
              id: v.id,
              colorId: v.colorId,
              size: v.size,
              sku: v.sku,
              priceOverride: v.priceOverride,
              stock: v.stock,
              lowStockThreshold: v.lowStockThreshold,
              isActive: v.isActive,
            }))}
            readOnly={!canEdit}
            canAdjust={canAdjust}
          />
        </Card>
        <Card title="Мэдээлэл">
          <ProductForm
            productId={product.id}
            readOnly={!canEdit}
            initial={{
              name: product.name,
              slug: product.slug,
              categoryId: product.categoryId,
              audience: product.audience,
              shortDescription: product.shortDescription,
              description: product.description,
              material: product.material,
              care: product.care,
              fit: product.fit ?? '',
              basePrice: product.basePrice,
              normalPrice: product.normalPrice,
              status: product.status,
              isFeatured: product.isFeatured,
              isNewArrival: product.isNewArrival,
              tags: product.tags,
              collectionIds,
              seoTitle: product.seoTitle ?? '',
              seoDescription: product.seoDescription ?? '',
            }}
            categories={options.categories.map((c) => ({ id: c.id, name: c.name }))}
            collections={options.collections.map((c) => ({ id: c.id, name: c.name, slug: c.slug }))}
          />
        </Card>
        <Card title={`Зураг (${images.length})`} actions={<span className="text-[14px] text-stone-500">Өнгөнд оноосон зураг тухайн өнгийг сонгоход гарна</span>}>
          <ImageManager
            productId={product.id}
            images={images.map((i) => ({ id: i.id, url: i.url, alt: i.alt, colorId: i.colorId, credit: i.credit }))}
            colors={colors.map((c) => ({ id: c.id, name: c.name }))}
            canEdit={canEdit}
            canUpload={hasPermission(actor.role, 'media.upload')}
            uploadsConfigured={cloudinaryConfigured()}
          />
        </Card>
      </div>
    </>
  )
}
