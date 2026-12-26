import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  DownloadCloud,
  Edit3,
  ImagePlus,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { BUNDLED_PRODUCT_IMAGES, PRODUCT_CATEGORIES } from '../constants/catalog';
import {
  initializeInitialCatalog,
  removeCatalogProduct,
  saveCatalogProduct,
  uploadProductPhoto,
} from '../services/adminService';
import type { CatalogProduct } from '../types/models';
import { auditCatalogAndInventoryIds, formatBDT, slugifyProductId } from '../utils/adminLedger';
import { ProductImage } from './ProductImage';

interface ProductsViewProps {
  products: CatalogProduct[];
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}

interface EditorState {
  isNew: boolean;
  id: string;
  name: string;
  category: string;
  wholesalePrice: string;
  customerPrice: string;
  availableSupply: string;
  imagePath: string;
  sortOrder: string;
  active: boolean;
}

export function ProductsView({ products, onToast }: ProductsViewProps) {
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [syncingInitial, setSyncingInitial] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<CatalogProduct | null>(null);
  const [search, setSearch] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const idAudit = useMemo(() => auditCatalogAndInventoryIds(products), [products]);

  const visibleProducts = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      (p.embeddedId ?? '').toLowerCase().includes(q)
    );
  });

  const mismatchCount = idAudit.catalogMismatches.size;
  const duplicateCount = idAudit.duplicateNameIds.size;

  const openNew = () => {
    setEditor({
      isNew: true,
      id: '',
      name: '',
      category: 'Flower Vase',
      wholesalePrice: '',
      customerPrice: '',
      availableSupply: '0',
      imagePath: '',
      sortOrder: String(products.length + 1),
      active: true,
    });
  };

  const openEdit = (p: CatalogProduct) => {
    setEditor({
      isNew: false,
      id: p.id,
      name: p.name,
      category: p.category,
      wholesalePrice: String(p.wholesalePrice),
      customerPrice: p.customerPrice !== null ? String(p.customerPrice) : '',
      availableSupply: String(p.availableSupply),
      imagePath: p.imagePath,
      sortOrder: String(p.sortOrder),
      active: p.active,
    });
  };

  const handleSyncInitial = async () => {
    setSyncingInitial(true);
    try {
      const updated = await initializeInitialCatalog(products);
      if (updated === 0) {
        onToast('info', 'All 11 initial GypCraft products and customer prices are already present.');
      } else {
        onToast('success', `Initialized/updated ${updated} catalog items with exact GypCraft prices.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to initialize catalog.');
    } finally {
      setSyncingInitial(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editor) return;
    setUploadingPhoto(true);
    try {
      const targetId = editor.id || slugifyProductId(editor.name || 'product');
      const result = await uploadProductPhoto(file, targetId);
      setEditor((prev) => (prev ? { ...prev, imagePath: result.url } : null));
      onToast(
        'success',
        result.mode === 'storage'
          ? 'Photo uploaded to Firebase Storage.'
          : 'Photo compressed and ready to save.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploadingPhoto(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    if (
      editor.wholesalePrice.trim() === '' ||
      editor.customerPrice.trim() === '' ||
      editor.availableSupply.trim() === ''
    ) {
      onToast('error', 'Enter wholesale price, customer selling price, and available quantity.');
      return;
    }
    const wholesale = Number(editor.wholesalePrice);
    const customer = Number(editor.customerPrice);
    const supply = Number(editor.availableSupply);
    const sortOrder = Number(editor.sortOrder) || 1;
    if (!editor.name.trim()) {
      onToast('error', 'Enter a product name.');
      return;
    }
    if (!Number.isFinite(wholesale) || wholesale < 0 || !Number.isFinite(customer) || customer < 0) {
      onToast('error', 'Enter valid non-negative prices.');
      return;
    }
    if (!Number.isFinite(supply) || supply < 0) {
      onToast('error', 'Enter a valid available quantity.');
      return;
    }
    const id = editor.isNew ? slugifyProductId(editor.name) : editor.id;
    setBusy(true);
    try {
      await saveCatalogProduct({
        id,
        name: editor.name,
        category: editor.category,
        wholesalePrice: wholesale,
        customerPrice: customer,
        availableSupply: supply,
        imagePath: editor.imagePath,
        sortOrder,
        active: editor.active,
      });
      setEditor(null);
      onToast('success', editor.isNew ? 'Product added to catalog.' : 'Product updated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (p: CatalogProduct) => {
    setBusy(true);
    try {
      await removeCatalogProduct(p.id);
      setConfirmDelete(null);
      onToast('success', `Removed "${p.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete product.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[#5A665F]">Editable wholesale and customer selling prices (BDT)</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5">
            Product Catalog
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={syncingInitial}
            onClick={() => void handleSyncInitial()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#D8CEBE] bg-white text-sm font-medium text-[#1A241E] hover:bg-[#F2ECE1] disabled:opacity-60 whitespace-nowrap"
          >
            {syncingInitial ? <Loader2 className="w-4 h-4 animate-spin" /> : <DownloadCloud className="w-4 h-4" />}
            Sync 11 Initial Prices
          </button>
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      <div className="max-w-sm">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter products by name or category"
          aria-label="Filter products"
          className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-white px-3.5 text-sm text-[#1A241E]"
        />
      </div>

      {(mismatchCount > 0 || duplicateCount > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {mismatchCount > 0 && (
            <p className="font-semibold text-[#B42318]">
              {mismatchCount} {mismatchCount === 1 ? 'product has' : 'products have'} mismatched doc and embedded IDs
            </p>
          )}
          {duplicateCount > 0 && (
            <p className="font-semibold text-[#9A6700]">
              {duplicateCount} {duplicateCount === 1 ? 'product shares' : 'products share'} a duplicate name with different IDs
            </p>
          )}
        </div>
      )}

      <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[760px]">
            <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
              <tr>
                <th className="py-3 px-5 font-medium">Product</th>
                <th className="py-3 px-3 font-medium">Category</th>
                <th className="py-3 px-3 font-medium text-right">Wholesale</th>
                <th className="py-3 px-3 font-medium text-right">Customer</th>
                <th className="py-3 px-3 font-medium text-right">Available Qty</th>
                <th className="py-3 px-3 font-medium">Status</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE1]">
              {visibleProducts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#5A665F]">
                    {products.length === 0
                      ? 'Catalog is empty. Click "Sync 11 Initial Prices" to load the GypCraft product list.'
                      : 'No matching products.'}
                  </td>
                </tr>
              ) : (
                visibleProducts.map((p) => {
                  const hasMismatch = idAudit.catalogMismatches.has(p.id);
                  const isDuplicate = idAudit.duplicateNameIds.has(p.id);
                  const fieldDisplay = p.embeddedId && p.embeddedId.length > 0 ? p.embeddedId : '(missing)';
                  const rowBg = hasMismatch
                    ? 'bg-[#FEF4F3] hover:bg-[#FCE8E6]'
                    : isDuplicate
                      ? 'bg-[#FBF4E4]/70 hover:bg-[#F7ECDA]'
                      : 'hover:bg-[#FAF7F2]/60';
                  return (
                  <tr key={p.id} className={rowBg}>
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-xl overflow-hidden border border-[#E5DDD0] shrink-0">
                          <ProductImage src={p.imagePath} alt={p.name} />
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold text-[#1A241E]">{p.name}</p>
                          <p className="text-[11px] text-[#5A665F] break-all">
                            doc:{' '}
                            <code className="bg-[#F2ECE1] text-[#1A241E] px-1 py-0.5 rounded font-mono">
                              {p.id}
                            </code>
                          </p>
                          <p className={`text-[11px] break-all ${hasMismatch ? 'text-[#B42318] font-semibold' : 'text-[#5A665F]'}`}>
                            field:{' '}
                            <code
                              className={`px-1 py-0.5 rounded font-mono ${
                                hasMismatch
                                  ? 'bg-[#FCE6E3] text-[#B42318]'
                                  : 'bg-[#F2ECE1] text-[#1A241E]'
                              }`}
                            >
                              {fieldDisplay}
                            </code>
                          </p>
                          {hasMismatch && (
                            <p className="text-[11px] font-semibold text-[#B42318]">
                              ID mismatch: doc ID and embedded ID do not match
                            </p>
                          )}
                          {isDuplicate && (
                            <p className="text-[11px] font-semibold text-[#9A6700]">
                              Duplicate product name with different IDs
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-[#5A665F]">{p.category}</td>
                    <td className="py-3 px-3 text-right tabular-nums font-semibold text-[#1B4332]">
                      {formatBDT(p.wholesalePrice)}
                    </td>
                    <td className={`py-3 px-3 text-right tabular-nums font-semibold ${p.customerPrice === null ? 'text-[#B42318]' : 'text-[#7A3E00]'}`}>
                      {p.customerPrice !== null ? formatBDT(p.customerPrice) : 'Not set'}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-[#1A241E]">
                      {p.availableSupply}
                    </td>
                    <td className={`py-3 px-3 text-xs font-semibold ${p.active ? 'text-[#1B4332]' : 'text-[#7D8780]'}`}>
                      {p.active ? 'Available' : 'Hidden'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        aria-label={`Edit ${p.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#1B4332] hover:bg-[#E8F0EC]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(p)}
                        aria-label={`Delete ${p.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#B42318] hover:bg-[#FEF4F3] ml-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {editor && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 gc-fade-in">
          <div className="bg-white border border-[#E5DDD0] rounded-2xl w-full max-w-lg max-h-[92dvh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-semibold text-[#1A241E]">
                {editor.isNew ? 'Add New Product' : `Edit ${editor.name}`}
              </h2>
              <button
                type="button"
                onClick={() => setEditor(null)}
                aria-label="Close modal"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#5A665F] hover:bg-[#F2ECE1]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="prod-name" className="block text-sm font-medium text-[#1A241E]">
                  Product Name
                </label>
                <input
                  id="prod-name"
                  type="text"
                  required
                  maxLength={100}
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="prod-cat" className="block text-sm font-medium text-[#1A241E]">
                    Category
                  </label>
                  <select
                    id="prod-cat"
                    value={editor.category}
                    onChange={(e) => setEditor({ ...editor, category: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
                  >
                    {PRODUCT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="prod-qty" className="block text-sm font-medium text-[#1A241E]">
                    Available Quantity
                  </label>
                  <input
                    id="prod-qty"
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={editor.availableSupply}
                    onChange={(e) => setEditor({ ...editor, availableSupply: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="prod-wholesale" className="block text-sm font-medium text-[#1A241E]">
                    Wholesale Price (৳)
                  </label>
                  <input
                    id="prod-wholesale"
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={editor.wholesalePrice}
                    onChange={(e) => setEditor({ ...editor, wholesalePrice: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="prod-customer" className="block text-sm font-medium text-[#1A241E]">
                    Customer Selling Price (৳)
                  </label>
                  <input
                    id="prod-customer"
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={editor.customerPrice}
                    onChange={(e) => setEditor({ ...editor, customerPrice: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E]"
                  />
                </div>
              </div>

              {/* Photo Upload / Selector */}
              <div className="space-y-2">
                <label className="block text-sm font-medium text-[#1A241E]">Product Photo</label>
                <div className="flex items-start gap-3">
                  <div className="w-16 h-16 rounded-xl overflow-hidden border border-[#E5DDD0] shrink-0">
                    <ProductImage src={editor.imagePath} alt={editor.name || 'Preview'} />
                  </div>
                  <div className="flex-1 space-y-2">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleFileChange(e)}
                      className="hidden"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={uploadingPhoto}
                        onClick={() => fileRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D8CEBE] bg-white text-xs font-semibold text-[#1B4332] hover:bg-[#E8F0EC]"
                      >
                        {uploadingPhoto ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ImagePlus className="w-3.5 h-3.5" />
                        )}
                        Upload Photo
                      </button>
                      <select
                        aria-label="Choose bundled GypCraft photo"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) setEditor({ ...editor, imagePath: e.target.value });
                        }}
                        className="min-h-[32px] rounded-lg border border-[#D8CEBE] bg-[#FAF7F2] px-2 text-xs text-[#1A241E]"
                      >
                        <option value="">Use existing asset…</option>
                        {BUNDLED_PRODUCT_IMAGES.map((img) => (
                          <option key={img.path} value={img.path}>
                            {img.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      value={editor.imagePath.startsWith('data:') ? '' : editor.imagePath}
                      onChange={(e) => setEditor({ ...editor, imagePath: e.target.value })}
                      placeholder={
                        editor.imagePath.startsWith('data:')
                          ? 'Uploaded photo attached (paste URL to replace)'
                          : 'Or paste image URL (https://... or /assets/...)'
                      }
                      className="w-full min-h-[36px] rounded-lg border border-[#D8CEBE] bg-[#FAF7F2] px-2.5 text-xs text-[#1A241E]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-2 text-sm text-[#1A241E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editor.active}
                    onChange={(e) => setEditor({ ...editor, active: e.target.checked })}
                    className="w-4 h-4 accent-[#1B4332]"
                  />
                  Available in Store Owner App
                </label>
                <div className="flex items-center gap-2">
                  <label htmlFor="prod-sort" className="text-xs text-[#5A665F]">
                    Sort order
                  </label>
                  <input
                    id="prod-sort"
                    type="number"
                    min={1}
                    value={editor.sortOrder}
                    onChange={(e) => setEditor({ ...editor, sortOrder: e.target.value })}
                    className="w-16 min-h-[34px] rounded-lg border border-[#D8CEBE] bg-[#FAF7F2] px-2 text-xs tabular-nums text-center"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EFEAE0]">
                <button
                  type="button"
                  onClick={() => setEditor(null)}
                  className="px-4 py-2 rounded-xl border border-[#D8CEBE] text-sm font-medium text-[#5A665F] hover:bg-[#F2ECE1]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-60"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editor.isNew ? 'Add Product' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 gc-fade-in">
          <div className="bg-white border border-[#E5DDD0] rounded-2xl max-w-sm w-full p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-[#1A241E]">Remove product?</h2>
            <p className="text-sm text-[#5A665F]">
              Remove <span className="font-semibold text-[#1A241E]">{confirmDelete.name}</span> from the catalog. Past transactions will remain intact.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 rounded-xl border border-[#D8CEBE] text-sm font-medium text-[#5A665F]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete(confirmDelete)}
                className="px-4 py-2 rounded-xl bg-[#B42318] text-white text-sm font-semibold hover:bg-[#912018] disabled:opacity-60"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
