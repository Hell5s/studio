
"use client";

import React, { useState, useEffect, useRef } from 'react';
import { 
  Save, 
  Loader2, 
  Sparkles,
  Upload,
  ShoppingBag,
  Package,
  Layers,
  Image as ImageIcon,
  Palette,
  X,
  Plus,
  Link as LinkIcon,
  Check
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogFooter
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { doc, serverTimestamp, getDocs, query, collection, orderBy, onSnapshot } from 'firebase/firestore';
import { useFirestore, updateDocumentNonBlocking } from '@/firebase';
import { adminGenerateProductDescription } from '@/ai/flows/admin-generate-product-description-flow';
import { Badge } from '@/components/ui/badge';
import { uploadImage } from '@/lib/uploadImage';
import { preservedSlugAliases, productSlug } from '@/lib/product-slug';
import { cn, getItemImageUrl } from '@/lib/utils';

interface EditProductDialogProps {
  product: any;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EditProductDialog({ product, open, onOpenChange }: EditProductDialogProps) {
  const db = useFirestore();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const variationInputRef = useRef<HTMLInputElement>(null);
  
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [generatingAI, setGeneratingAI] = useState(false);
  const [activeVariationIndex, setActiveVariationIndex] = useState<number | null>(null);
  const [galleryPickerIndex, setGalleryPickerIndex] = useState<number | null>(null);
  const [categoriesList, setCategoriesList] = useState<any[]>([]);
  const [sizeInput, setSizeInput] = useState('');
  
  const fixedList = ['PP', 'P', 'M', 'G', 'GG', 'G1', 'G2', 'G3', 'G4'];

  const [formData, setFormData] = useState({
    name: '',
    slug: '',
    description: '',
    longDescription: '',
    category: '',
    categories: [] as string[],
    collection: '',
    badge: '',
    image: '',
    gallery: [] as string[],
    stock: '',
    sizes: '',
    colors: '',
    published: true,
    featured: false,
    bestseller: false,
    showInSale: false,
    sourceUrl: '',
    variations: [] as { color: string; image: string; images?: string[] }[]
  });

  useEffect(() => {
    if (!db) return;
    const q = query(collection(db, 'categories'), orderBy('name'));
    const unsubscribe = onSnapshot(q, (snap) => {
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setCategoriesList(data);
    });
    return () => unsubscribe();
  }, [db]);

  useEffect(() => {
    if (product) {
      const allSizes = Array.isArray(product.sizes) ? product.sizes : (product.sizes?.split(',').map((s:string) => s.trim()) || []);
      const fixed = allSizes.filter((s:any) => fixedList.includes(s));
      const custom = allSizes.filter((s:any) => !fixedList.includes(s));

      setFormData({
        ...product,
        price: product.price?.toString() || '',
        oldPrice: product.oldPrice?.toString() || '',
        description: product.description || '',
        longDescription: product.longDescription || '',
        category: product.category || '',
        categories: product.categories || (product.category ? [product.category] : []),
        collection: product.collection || 'Moda Fitness',
        badge: product.badge || '',
        image: product.image || '',
        gallery: product.images || [],
        stock: product.stock?.toString() || '',
        sizes: fixed.join(', '),
        colors: product.colors?.join(', ') || '',
        published: product.published !== false,
        featured: !!product.featured,
        bestseller: !!product.bestseller,
        showInSale: !!product.showInSale,
        sourceUrl: product.sourceUrl || '',
        variations: product.variations || []
      });
      setSizeInput(custom.join(', '));
    }
  }, [product]);

  const uploadToCloudinary = async (file: File) => {
    return uploadImage(file, { kind: 'image' });
  };

  const parsePrice = (val: string) => {
    if (!val) return 0;
    return Number(String(val).replace(/\./g, "").replace(",", ".")) || 0;
  };

  const toggleCategory = (catName: string) => {
    setFormData(prev => {
      const newCats = prev.categories.includes(catName)
        ? prev.categories.filter(c => c !== catName)
        : [...prev.categories, catName];
      return { ...prev, categories: newCats };
    });
  };

  const handleToggleSize = (size: string) => {
    let sizesArr = formData.sizes.split(',').map(s => s.trim()).filter(Boolean);
    if (sizesArr.includes(size)) {
      sizesArr = sizesArr.filter(s => s !== size);
    } else {
      sizesArr.push(size);
    }
    setFormData({ ...formData, sizes: sizesArr.join(', ') });
  };

  const handleAddVariation = () => {
    setFormData(prev => ({
      ...prev,
      variations: [...prev.variations, { color: '', image: '', images: [] }]
    }));
  };

  const handleVariationChange = (index: number, field: string, value: any) => {
    const newVars = [...formData.variations];
    newVars[index] = { ...newVars[index], [field]: value };
    setFormData({ ...formData, variations: newVars });
  };

  const handleRemoveVariation = (index: number) => {
    setFormData(prev => ({
      ...prev,
      variations: prev.variations.filter((_, i) => i !== index)
    }));
  };

  const handleSave = () => {
    if (!product?.id) return;
    if (formData.categories.length === 0) {
      toast({ title: "Seleção obrigatória", description: "Vincule pelo menos uma categoria ao produto.", variant: "destructive" });
      return;
    }
    
    setLoading(true);
    const docRef = doc(db, 'products', product.id);
    
    const finalMainImage = formData.image || (formData.gallery.length > 0 ? formData.gallery[0] : '');

    const fixedSizes = formData.sizes.split(',').map(s => s.trim()).filter(Boolean);
    const customSizes = sizeInput.split(',').map(s => s.trim()).filter(Boolean);
    const finalSizes = Array.from(new Set([...fixedSizes, ...customSizes]));

    // Resolve categoryId para a categoria principal selecionada
    const primaryCatName = formData.categories[0] || '';
    const primaryCat = categoriesList.find(c => c.name === primaryCatName);
    const categoryId = primaryCat?.id || null;

    updateDocumentNonBlocking(docRef, {
      ...formData,
      // Slug sempre do nome atual; nome anterior vira alias para o
      // link já compartilhado continuar resolvendo após renomear.
      // Só edição real (product com id) preserva alias; campos
      // antigos espalhados do product são limpos (consolidados acima).
      slug: productSlug(formData.name),
      slugAliases: product?.id ? preservedSlugAliases(product, formData.name) : [],
      previousSlugs: [],
      aliases: [],
      price: parsePrice(String(product.price)),
      oldPrice: formData.oldPrice ? parsePrice(formData.oldPrice) : null,
      stock: Number(formData.stock) || 0,
      sizes: finalSizes,
      colors: formData.colors.split(',').map(c => c.trim()).filter(c => c),
      category: primaryCatName,
      categoryId: categoryId,
      categories: formData.categories,
      image: finalMainImage,
      images: formData.gallery.length > 0 ? formData.gallery : [finalMainImage],
      updatedAt: serverTimestamp()
    });

    toast({ title: "Alterações Salvas!" });
    setLoading(false);
    onOpenChange(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !product?.id) return;

    setUploading(true);
    try {
      const url = await uploadToCloudinary(file);
      setFormData(prev => ({ ...prev, image: url }));
      toast({ title: "Imagem principal no Cloudinary!" });
    } catch (error: any) {
      toast({ title: "Erro no upload Cloudinary", variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !product?.id) return;
    
    setUploading(true);
    try {
      const newUrls: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const url = await uploadToCloudinary(file);
        newUrls.push(url);
      }
      setFormData(prev => ({ 
        ...prev, 
        gallery: [...prev.gallery, ...newUrls] 
      }));
      toast({ title: `${newUrls.length} imagens na galeria Cloudinary!` });
    } catch (error: any) {
      toast({ title: "Erro no upload da galeria", variant: "destructive" });
    } finally {
      setUploading(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleVariationFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || activeVariationIndex === null || !product?.id) return;
    
    setUploading(true);
    try {
      const url = await uploadToCloudinary(file);
      setFormData(prev => {
        const newVars = [...prev.variations];
        const currentImages = newVars[activeVariationIndex!].images || (newVars[activeVariationIndex!].image ? [newVars[activeVariationIndex!].image] : []);
        const newImages = [url, ...currentImages];
        newVars[activeVariationIndex!] = { 
          ...newVars[activeVariationIndex!], 
          images: newImages,
          image: url 
        };
        return { ...prev, variations: newVars };
      });
      toast({ title: "Foto da cor carregada!" });
    } catch (error: any) {
      toast({ title: "Erro no upload da cor", variant: "destructive" });
    } finally {
      setUploading(false);
      setActiveVariationIndex(null);
      e.target.value = '';
    }
  };

  const handleAIGenerate = async () => {
    if (!formData.name || !product.price) {
      toast({ title: "Dados incompletos", variant: "destructive" });
      return;
    }
    setGeneratingAI(true);
    try {
      const result = await adminGenerateProductDescription({
        productName: formData.name,
        category: formData.categories[0] || formData.category,
        price: `R$ ${product.price}`,
        keyFeatures: [formData.brand, product.shippingTime]
      });
      setFormData(prev => ({ 
        ...prev, 
        longDescription: result.description,
        description: result.description.split('.')[0] + '.'
      }));
      toast({ title: "IA: Texto Criado" });
    } catch (error) {
      toast({ title: "IA Indisponível", variant: "destructive" });
    } finally {
      setGeneratingAI(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto rounded-[3rem] p-0 border-none shadow-2xl bg-[#FFF9F7]">
        <div className="bg-primary p-8 text-primary-foreground relative">
          <div className="flex items-center gap-6">
            <div className="h-20 w-20 rounded-2xl overflow-hidden bg-white/20 backdrop-blur-md border border-white/10 relative group cursor-pointer" onClick={() => fileInputRef.current?.click()}>
              {formData.image ? (
                <img src={formData.image} className="h-full w-full object-cover" />
              ) : (
                <div className="h-full w-full flex items-center justify-center"><ImageIcon className="h-6 w-6 opacity-20" /></div>
              )}
              <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                {uploading && activeVariationIndex === null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              </div>
              <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={handleFileUpload} />
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.4em] text-accent">Gestão de Produto</p>
              <DialogHeader>
                <DialogTitle className="text-2xl font-headline font-bold text-left">{formData.name || 'Editando Peça'}</DialogTitle>
              </DialogHeader>
            </div>
          </div>
        </div>

        <div className="p-10 grid md:grid-cols-2 gap-10">
          <div className="space-y-8">
            <div className="grid gap-4">
              <Label className="text-accent uppercase tracking-widest text-[10px] font-bold flex items-center gap-2"><Package className="h-3 w-3" /> Identidade</Label>
              <div className="space-y-2">
                <Input value={formData.name} onChange={(e) => setFormData({...formData, name: e.target.value})} placeholder="Nome do Produto" />
                <div className="relative">
                  <LinkIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input value={formData.sourceUrl} onChange={e => setFormData({...formData, sourceUrl: e.target.value})} placeholder="Link do Produto (Fornecedor)" className="pl-9 h-10 text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Input value={formData.collection} onChange={e => setFormData({...formData, collection: e.target.value})} placeholder="Coleção" />
                <div className="space-y-4 col-span-2">
                  <div className="flex justify-between items-center px-2">
                    <Label className="text-primary uppercase tracking-widest text-[10px] font-bold">Categorias Vinculadas</Label>
                    <Badge variant="outline" className="text-[9px] border-primary/10">{formData.categories.length} selecionadas</Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 p-3 bg-white border border-primary/5 rounded-2xl max-h-[120px] overflow-y-auto no-scrollbar">
                    {categoriesList.map(cat => (
                      <div key={cat.id} className="flex items-center gap-2 cursor-pointer" onClick={() => toggleCategory(cat.name)}>
                        <Checkbox 
                          id={`edit-cat-${cat.id}`} 
                          checked={formData.categories.includes(cat.name)} 
                          onCheckedChange={() => toggleCategory(cat.name)}
                        />
                        <label htmlFor={`edit-cat-${cat.id}`} className="text-[10px] font-medium text-primary/60 truncate cursor-pointer">
                          {cat.name}
                        </label>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="flex items-center justify-between text-primary border-b border-gray-200 pb-3">
                <div className="flex items-center gap-3 text-accent">
                  <ImageIcon className="h-5 w-5" />
                  <h4 className="text-[11px] font-bold uppercase tracking-widest">Galeria de Fotos</h4>
                </div>
                <Button variant="ghost" size="sm" onClick={() => galleryInputRef.current?.click()} className="h-8 text-accent text-[10px] font-bold uppercase border border-accent/20 rounded-full px-4">+ Fotos</Button>
              </div>
              <input type="file" ref={galleryInputRef} className="hidden" accept="image/*" multiple onChange={handleGalleryUpload} />
              
              <div className="grid grid-cols-4 md:grid-cols-5 gap-4">
                 {formData.gallery.map((img, idx) => (
                   <div key={idx} className="relative aspect-square rounded-xl overflow-hidden bg-white border border-gray-100 group shadow-sm">
                      <img src={img} className="w-full h-full object-cover" />
                      <button 
                        onClick={() => setFormData(prev => ({ ...prev, gallery: prev.gallery.filter((_, i) => i !== idx) }))}
                        className="absolute top-1 right-1 p-1 bg-red-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X className="h-3 w-3" />
                      </button>
                   </div>
                 ))}
                 {uploading && !activeVariationIndex && (
                   <div className="aspect-square rounded-xl bg-white flex items-center justify-center border-2 border-dashed border-accent/20">
                     <Loader2 className="h-5 w-5 animate-spin text-accent" />
                   </div>
                 )}
              </div>
            </div>

            <div className="grid gap-4 bg-white p-6 rounded-3xl border border-primary/5 shadow-sm">
              <input 
                type="file" 
                ref={variationInputRef} 
                className="hidden" 
                accept="image/*" 
                onChange={handleVariationFileUpload} 
              />
              <div className="flex justify-between items-center">
                <Label className="text-accent uppercase tracking-widest text-[10px] font-bold flex items-center gap-2"><Palette className="h-3 w-3" /> Fotos por Cor (Selecione na galeria)</Label>
                <Button variant="ghost" size="sm" onClick={handleAddVariation} className="h-7 text-[8px] font-bold uppercase text-accent border border-accent/10 px-3">Add Cor</Button>
              </div>
              <div className="space-y-3">
                {formData.variations.map((v, i) => (
                  <div key={i} className="space-y-3 p-3 bg-secondary/20 rounded-2xl border border-primary/5">
                    <div className="flex gap-3 items-center">
                      <div 
                        className="h-12 w-10 rounded-lg overflow-hidden bg-white border border-primary/10 flex-shrink-0 relative cursor-pointer group/thumb"
                        onClick={() => {
                          setActiveVariationIndex(i);
                          variationInputRef.current?.click();
                        }}
                      >
                        {v.image ? (
                          <img src={getItemImageUrl(v.image)} className="h-full w-full object-cover" />
                        ) : (
                          <div className="h-full w-full flex items-center justify-center bg-secondary/50 text-primary/20"><Upload className="h-3 w-3" /></div>
                        )}
                        {uploading && activeVariationIndex === i && (
                          <div className="absolute inset-0 bg-white/60 flex items-center justify-center">
                            <Loader2 className="h-3 w-3 animate-spin text-primary" />
                          </div>
                        )}
                      </div>
                      <Input placeholder="Cor" value={v.color} onChange={e => handleVariationChange(i, 'color', e.target.value)} className="h-10 text-[10px] bg-white border-none rounded-xl px-4 flex-1" />
                      <button 
                        type="button"
                        onClick={() => setGalleryPickerIndex(galleryPickerIndex === i ? null : i)}
                        className="text-[9px] font-bold uppercase text-accent underline whitespace-nowrap"
                      >
                        Fotos ({v.images?.length || 0})
                      </button>
                      <button onClick={() => handleRemoveVariation(i)} className="text-red-400 hover:text-red-600"><X className="h-4 w-4" /></button>
                    </div>
                    
                    {galleryPickerIndex === i && (
                      <div className="w-full grid grid-cols-6 gap-2 p-3 bg-white rounded-xl border border-primary/10 animate-in slide-in-from-top-2">
                        {[formData.image, ...formData.gallery].filter(Boolean).map((img, imgIdx) => {
                          const url = getItemImageUrl(img);
                          if (!url) return null;
                          const isSelected = v.images?.includes(url) || v.image === url;
                          return (
                            <button
                              key={imgIdx}
                              type="button"
                              onClick={() => {
                                const newVars = [...formData.variations];
                                const currentImages = newVars[i].images || (newVars[i].image ? [newVars[i].image] : []);
                                const newImages = currentImages.includes(url) 
                                  ? currentImages.filter((u:any) => u !== url)
                                  : [...currentImages, url];
                                newVars[i] = { 
                                  ...newVars[i], 
                                  images: newImages,
                                  image: newImages[0] || '' 
                                };
                                setFormData(prev => ({ ...prev, variations: newVars }));
                              }}
                              className={cn(
                                "aspect-square rounded-md overflow-hidden border-2 transition-all relative",
                                isSelected ? "border-primary scale-95" : "border-primary/10"
                              )}
                            >
                              <img src={url} className="h-full w-full object-cover" />
                              {isSelected && (
                                <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                                  <Check className="h-4 w-4 text-white" />
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid gap-4">
              <Label className="text-accent uppercase tracking-widest text-[10px] font-bold flex items-center gap-2"><Layers className="h-3 w-3" /> Valores e Atributos</Label>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase ml-1">Preço Venda</span>
                  <Input value={formData.price} onChange={e => setFormData({...formData, price: e.target.value})} placeholder="129,90" />
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] font-bold text-muted-foreground uppercase ml-1">Preço Original "De"</span>
                  <Input value={formData.oldPrice} onChange={e => setFormData({...formData, oldPrice: e.target.value})} placeholder="169,90" />
                </div>
              </div>
              <div className="flex items-center justify-between p-4 bg-white rounded-xl border border-primary/5">
                <div className="space-y-0.5">
                  <Label className="text-[11px] font-bold uppercase text-primary">Incluir na vitrine SIZE</Label>
                  <p className="text-[9px] text-muted-foreground italic">Mesmo sem desconto cadastrado, o produto aparece na página SIZE (Economize com Sofisticação) quando esta opção estiver ligada.</p>
                </div>
                <Switch checked={formData.showInSale} onCheckedChange={v => setFormData({...formData, showInSale: v})} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Input type="number" value={formData.stock} onChange={e => setFormData({...formData, stock: e.target.value})} placeholder="Estoque" />
                <Input value={formData.badge} onChange={e => setFormData({...formData, badge: e.target.value})} placeholder="Badge (Novo, Oferta)" />
              </div>
              
              <div className="space-y-3 pt-2">
                <Label className="text-accent uppercase tracking-widest text-[10px] font-bold">Tamanhos Disponíveis</Label>
                <div className="flex flex-wrap gap-2">
                  {['PP', 'P', 'M', 'G', 'GG', 'G1', 'G2', 'G3', 'G4'].map(size => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => handleToggleSize(size)}
                      className={cn(
                        "px-3 py-1.5 rounded-full text-[10px] font-bold border transition-all",
                        formData.sizes.split(',').map(s => s.trim()).includes(size)
                          ? "bg-primary text-white border-primary shadow-md"
                          : "bg-white text-primary border-primary/10 hover:border-primary/40"
                      )}
                    >
                      {size}
                    </button>
                  ))}
                </div>
                <div className="mt-2 space-y-2">
                  <Label className="text-[8px] font-bold uppercase text-primary/40 ml-2">Outro tamanho (opcional)</Label>
                  <div className="flex flex-wrap gap-1.5 p-2.5 bg-secondary/10 rounded-xl items-center border border-primary/5">
                    <input
                      value={sizeInput}
                      onChange={e => setSizeInput(e.target.value)}
                      placeholder="Ex: Único, 38..."
                      className="flex-1 bg-transparent border-none outline-none text-[10px] px-1"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-8">
            <div className="grid gap-4">
              <div className="flex items-center justify-between">
                <Label className="text-accent uppercase tracking-widest text-[10px] font-bold flex items-center gap-2"><Sparkles className="h-3 w-3" /> Editorial IA</Label>
                <Button variant="outline" size="sm" onClick={handleAIGenerate} disabled={generatingAI} className="h-8 rounded-full border-accent/20 text-accent">IA Editorial</Button>
              </div>
              <Textarea value={formData.longDescription} onChange={e => setFormData({...formData, longDescription: e.target.value})} placeholder="Descrição Completa" className="min-h-[200px]" />
            </div>

            <div className="p-6 rounded-3xl bg-secondary/30 border border-primary/5 space-y-4">
              <div className="flex items-center justify-between"><Label className="font-bold">Publicado</Label><Switch checked={formData.published} onCheckedChange={v => setFormData({...formData, published: v})} /></div>
              <div className="flex items-center justify-between"><Label className="font-bold">Destaque na Home</Label><Switch checked={formData.featured} onCheckedChange={v => setFormData({...formData, featured: v})} /></div>
              <div className="flex items-center justify-between"><Label className="font-bold">Mais Vendido</Label><Checkbox checked={formData.bestseller} onCheckedChange={(v) => setFormData({...formData, bestseller: !!v})} /></div>
            </div>
          </div>
        </div>

        <DialogFooter className="p-8 bg-secondary/20 border-t border-primary/5">
          <Button variant="ghost" onClick={() => onOpenChange(false)} className="rounded-full px-8 text-[10px] font-bold uppercase tracking-widest">Cancelar</Button>
          <Button onClick={handleSave} disabled={loading} className="rounded-full px-12 h-14 bg-primary text-white text-[10px] font-bold uppercase tracking-widest shadow-xl">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
