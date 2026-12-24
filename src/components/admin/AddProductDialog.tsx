
"use client";

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { 
  Save, 
  Loader2, 
  Upload, 
  Sparkles,
  Package,
  Layers,
  ImageIcon,
  Palette,
  X,
  Plus,
  Move,
  Pencil,
  TrendingUp,
  Minus,
  Check,
  Presentation,
  Link as LinkIcon,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Monitor,
  Smartphone
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { privateProductRef, splitProductPayload } from '@/lib/product-private';
import { preservedSlugAliases, productSlug } from '@/lib/product-slug';
import { doc, serverTimestamp, collection, getDocs, query, orderBy, where, arrayUnion, arrayRemove, getDoc, addDoc, setDoc, Timestamp, onSnapshot } from 'firebase/firestore';
import { useFirestore, updateDocumentNonBlocking, useMemoFirebase, useCollection, errorEmitter, FirestorePermissionError } from '@/firebase';
import { adminGenerateProductDescription } from '@/ai/flows/admin-generate-product-description-flow';
import { uploadImage } from '@/lib/uploadImage';
import { cn, getItemImageUrl } from '@/lib/utils';
import Cropper from 'react-easy-crop';
import { Badge } from '@/components/ui/badge';
import { getCroppedImgBlob } from '@/lib/cropImage';

const DEFAULT_ZOOM = 1.0;

// Pool de data para avaliações demonstrativas
const DEMO_REVIEWS_POOL = {
  names: ["VALENTINA S.", "HELENA M.", "BEATRIZ R.", "ISABELA F.", "CAMILA G.", "LARISSA P.", "JULIANA B.", "MARIA CLARA T.", "SOPHIA V.", "ALICE L.", "GIOVANNA C.", "MANUELA D.", "LÍVIA H.", "LORENA K.", "MAYA P."],
  headlines: [
    "Simplesmente deslumbrante!", "Caimento impecável", "Qualidade surpreendente", 
    "Superou as expectativas", "Elegância pura", "Minha nova peça favorita", 
    "Acabamento de luxo", "Veste muito bem", "Amei cada detalhe", "Sofisticação garantida"
  ],
  comments: [
    "O tecido é maravilhoso e o caimento valoriza muito o corpo. Recomendo demais!",
    "A cor é ainda mais bonita pessoalmente. Entrega rápida e embalagem caprichada.",
    "Fiquei impressionada com a qualidade do acabamento. Vale cada centavo.",
    "Uma peça atemporal que toda mulher deveria ter no guarda-roupa. Sofisticação pura.",
    "O atendimento foi ótimo e o produto é de altíssimo nível. Com certeza comprarei mais.",
    "Tecido leve e confortável, perfeito para qualquer ocasião especial.",
    "A modelagem é perfeita, seguiu exatamente a tabela de medidas.",
    "Simplesmente apaixonada! O brilho do tecido é sutil e elegante.",
    "Chegou super rápido. A Toda Bela realmente entende de moda feminina de luxo.",
    "É difícil encontrar peças com esse nível de detalhe. Parabéns pela curadoria."
  ]
};

interface AddProductDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product?: any;
}

/**
 * Sub-componente interno para gerenciar o estado do editor de recorte.
 * Keyed pela URL da imagem no componente pai para garantir reinicialização limpa.
 */
function ImageCropEditorContent({ 
  image, 
  onSave, 
  onCancel,
  isSavingExternal
}: { 
  image: any, 
  onSave: (data: { url: string, originalUrl: string, crop: any, zoom: number }) => Promise<void>,
  onCancel: () => void,
  isSavingExternal: boolean
}) {
  const { toast } = useToast();
  const [crop, setCrop] = useState(image?.crop ?? { x: 0, y: 0 });
  const [zoom, setZoom] = useState(image?.zoom ?? DEFAULT_ZOOM);
  const [isFullImageMode, setIsFullImageMode] = useState(false);
  const [mediaSize, setMediaSize] = useState<{ width: number, height: number, naturalWidth: number, naturalHeight: number } | null>(null);
  const [cropSize, setCropSize] = useState({ width: 0, height: 0 });
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<any>(null);
  const [isSavingInternal, setIsSavingInternal] = useState(false);

  const rawSource = typeof image === 'string' ? image : (image?.originalUrl || image?.url);
  // Usa a original em resolução total (não a variante 1080) para o recorte não perder qualidade
  const sourceUrl = typeof rawSource === 'string' ? rawSource.replace(/(\/img\/[^/]+)\/\d+\.webp$/, '$1/orig.webp') : rawSource;

  const calculatedMinZoom = useMemo(() => {
    if (!mediaSize || !cropSize.width || !cropSize.height) return 1.0;
    return Math.max(cropSize.width / mediaSize.width, cropSize.height / mediaSize.height);
  }, [mediaSize, cropSize]);

  const realResolution = useMemo(() => {
    if (!croppedAreaPixels || !mediaSize) return null;
    const { width, height, x, y } = croppedAreaPixels;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    const intersectedWidth = Math.max(0, Math.min(x + width, mediaSize.naturalWidth) - Math.max(x, 0));
    const intersectedHeight = Math.max(0, Math.min(y + height, mediaSize.naturalHeight) - Math.max(y, 0));
    return { width: Math.round(intersectedWidth), height: Math.round(intersectedHeight) };
  }, [croppedAreaPixels, mediaSize]);

  const handleSave = async () => {
    if (!croppedAreaPixels || isSavingInternal) return;
    setIsSavingInternal(true);
    try {
      const blob = await getCroppedImgBlob(sourceUrl, croppedAreaPixels);
      const file = new File([blob], 'cropped.jpg', { type: 'image/jpeg' });
      
      const url = await uploadImage(file, { kind: 'image' });

      await onSave({
        url,
        originalUrl: sourceUrl,
        crop,
        zoom
      });
    } catch (err: any) {
      toast({ title: "Erro ao salvar recorte", description: err.message, variant: "destructive" });
    } finally {
      setIsSavingInternal(false);
    }
  };

  return (
    <>
      <div className="relative h-[85vh] w-full overflow-hidden bg-black rounded-t-[2rem]">
        <Cropper
          image={sourceUrl}
          crop={crop}
          zoom={zoom}
          aspect={3/5}
          onCropChange={setCrop}
          onZoomChange={(z) => {
            setIsFullImageMode(false);
            setZoom(z);
          }}
          onCropSizeChange={setCropSize}
          onCropComplete={(_croppedArea, pixels) => setCroppedAreaPixels(pixels)}
          onMediaLoaded={setMediaSize}
          showGrid={false}
          cropShape="rect"
          minZoom={isFullImageMode ? 0.8 : calculatedMinZoom}
          maxZoom={3}
          restrictPosition={!isFullImageMode}
          style={{ containerStyle: { width: '100%', height: '100%', position: 'relative' } }}
        />
      </div>
      <div className="p-8 bg-[#2A1F22] flex items-center justify-between gap-8">
        <div className="flex-1 flex flex-col gap-4">
          {realResolution ? (
            <p className={cn(
              "text-[10px] font-bold uppercase tracking-wider",
              realResolution.height >= 1200 ? "text-green-500" :
              realResolution.height >= 800 ? "text-yellow-500" : "text-red-500"
            )}>
              RESOLUÇÃO DO RECORTE: {realResolution.width} × {realResolution.height} PX
            </p>
          ) : (
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/40">CALCULANDO...</p>
          )}
          <div className="flex items-center gap-4">
            <button onClick={() => setZoom(z => Math.max(isFullImageMode ? 0.8 : calculatedMinZoom, z - 0.1))} className="text-white p-2 hover:bg-white/10 rounded-full transition-colors"><Minus className="h-4 w-4" /></button>
            <input 
              type="range" min={isFullImageMode ? 0.8 : calculatedMinZoom} max={3} step={0.01} value={zoom} 
              onChange={e => { setIsFullImageMode(false); setZoom(Number(e.target.value)); }} 
              className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer accent-accent" 
            />
            <button onClick={() => setZoom(z => Math.min(3, z + 0.1))} className="text-white p-2 hover:bg-white/10 rounded-full transition-colors"><Plus className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="flex gap-4 items-center">
          <button onClick={() => { setIsFullImageMode(false); setZoom(DEFAULT_ZOOM); setCrop({ x: 0, y: 0 }); }} className="text-[9px] font-bold uppercase text-accent/60 hover:text-accent transition-colors">ZOOM PADRÃO</button>
          <button onClick={() => { setIsFullImageMode(true); setZoom(1.0); setCrop({ x: 0, y: 0 }); }} className="text-[9px] font-bold uppercase text-white/40 hover:text-white transition-colors">FOTO INTEIRA</button>
          <button onClick={() => { setCrop({ x: 0, y: 0 }); }} className="text-[9px] font-bold uppercase text-white/40 hover:text-white transition-colors">CENTRALIZAR</button>
          <Button variant="ghost" onClick={onCancel} className="text-white uppercase text-[10px] font-bold" disabled={isSavingInternal}>CANCELAR</Button>
          <Button onClick={handleSave} disabled={isSavingInternal} className="bg-accent text-primary font-bold uppercase text-[10px] h-12 px-10 rounded-full min-w-[200px]">
            {isSavingInternal ? <Loader2 className="h-4 w-4 animate-spin" /> : 'SALVAR ENQUADRAMENTO'}
          </Button>
        </div>
      </div>
    </>
  );
}

export function AddProductDialog({ open, onOpenChange, product }: AddProductDialogProps) {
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
  const [colorInput, setColorInput] = useState('');
  const [sizeInput, setSizeInput] = useState('');

  const [editingImage, setEditingImage] = useState<{ index: number, field: 'gallery' | 'image' } | null>(null);

  // Vitrines
  const showcasesQuery = useMemoFirebase(() => query(collection(db, 'homeShowcaseSections'), where('active', '==', true)), [db]);
  const { data: showcases } = useCollection(showcasesQuery);
  const [selectedShowcaseIds, setSelectedShowcaseIds] = useState<Set<string>>(new Set());

  const fixedList = ['PP', 'P', 'M', 'G', 'GG', 'G1', 'G2', 'G3', 'G4'];

  useEffect(() => {
    if (!db) return;
    const q = query(collection(db, 'categories'), orderBy('name'));
    const unsubscribe = onSnapshot(q, (snap) => {
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setCategoriesList(data);
    }, (error) => {
      console.error("Erro ao ouvir categorias:", error);
    });
    return () => unsubscribe();
  }, [db]);
  
  const [formData, setFormData] = useState({
    name: '',
    price: '',
    oldPrice: '',
    cost: '',
    supplierUrl: '',
    supplierName: '',
    internalNotes: '',
    description: '',
    longDescription: '',
    category: 'Vestidos',
    categories: [] as string[],
    collection: 'Nova Coleção',
    badge: 'Novo',
    image: '' as any,
    gallery: [] as any[],
    stock: '10',
    sizes: 'P, M, G, GG',
    colors: '',
    published: true,
    featured: false,
    bestseller: false,
    showInSale: false,
    variations: [] as { color: string; image: any; images?: any[]; soldOut?: boolean }[],
    soldOutSizes: [] as string[]
  });

  useEffect(() => {
    if (open) {
      if (product) {
        const allSizes = Array.isArray(product.sizes) ? product.sizes : (product.sizes?.split(',').map((s:string) => s.trim()) || []);
        const fixed = allSizes.filter((s:any) => fixedList.includes(s));
        const custom = allSizes.filter((s:any) => !fixedList.includes(s));

        setFormData({
          name: product.name || '',
          price: product.price?.toString() || '',
          oldPrice: product.oldPrice?.toString() || '',
          cost: product.cost?.toString() || '',
          supplierUrl: product.supplierUrl || product.sourceUrl || '',
          supplierName: product.supplierName || product.vendorName || '',
          internalNotes: product.internalNotes || '',
          description: product.description || '',
          longDescription: product.longDescription || '',
          category: product.category || 'Vestidos',
          categories: product.categories || (product.category ? [product.category] : []),
          collection: product.collection || 'Nova Coleção',
          badge: product.badge || '',
          image: product.image || '',
          gallery: product.images || [],
          stock: product.stock?.toString() || '10',
          sizes: fixed.join(', '),
          colors: Array.isArray(product.colors) ? product.colors.join(', ') : (product.colors || ''),
          published: product.published !== false,
          featured: !!product.featured,
          bestseller: !!product.bestseller,
          showInSale: !!product.showInSale,
          variations: product.variations || [],
          soldOutSizes: Array.isArray(product.soldOutSizes) ? product.soldOutSizes : []
        });
        setSizeInput(custom.join(', '));

        if (showcases) {
          const initial = new Set<string>();
          showcases.forEach(s => {
            if (s.productIds?.includes(product.id)) {
              initial.add(s.id);
            }
          });
          setSelectedShowcaseIds(initial);
        }
      } else {
        setFormData({
          name: '', price: '', oldPrice: '', cost: '', supplierUrl: '', supplierName: '',
          internalNotes: '', description: '', longDescription: '',
          category: 'Vestidos', categories: [], collection: 'Nova Coleção', badge: 'Novo', image: '', 
          gallery: [], stock: '10', sizes: 'P, M, G, GG', colors: '', published: true, 
          featured: false, bestseller: false, showInSale: false, variations: [], soldOutSizes: []
        });
        setSizeInput('');
        setSelectedShowcaseIds(new Set());
      }
    }
  }, [open, product?.id, showcases]); 

  const uploadToCloudinary = async (file: File, signal?: AbortSignal) => {
    return uploadImage(file, { kind: 'image', signal });
  };

  const generateDemoReviews = async (productId: string, productName: string, productImage: string) => {
    const settingsSnap = await getDoc(doc(db, 'settings', 'reviews'));
    const settings = settingsSnap.data();
    
    if (settings?.demoEnabled === false) return;

    const min = settings?.minQty || 4;
    const max = settings?.maxQty || 12;
    const qty = Math.floor(Math.random() * (max - min + 1)) + min;

    const shuffle = (array: any[]) => [...array].sort(() => 0.5 - Math.random());
    const names = shuffle(DEMO_REVIEWS_POOL.names);
    const headlines = shuffle(DEMO_REVIEWS_POOL.headlines);
    const comments = shuffle(DEMO_REVIEWS_POOL.comments);

    for (let i = 0; i < qty; i++) {
      const review = {
        productId,
        productName,
        productImage,
        userId: 'demo',
        user: names[i % names.length],
        headline: headlines[i % headlines.length],
        comment: comments[i % comments.length],
        rating: Math.random() > 0.3 ? 5 : 4,
        recommended: true,
        qualityRating: 5,
        fitRating: 5,
        colorRating: 5,
        images: [],
        isDemo: true,
        status: 'published',
        createdAt: Timestamp.fromDate(new Date(Date.now() - Math.floor(Math.random() * 15 * 24 * 60 * 60 * 1000)))
      };
      await addDoc(collection(db, 'reviews'), review);
    }
  };

  const parseSafeNumber = (val: any) => {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    let str = String(val).trim();
    if (str.includes(',') && str.includes('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else if (str.includes(',')) {
      str = str.replace(',', '.');
    }
    const num = parseFloat(str);
    return isNaN(num) ? 0 : num;
  };

  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData(prev => ({ ...prev, name: e.target.value }));
  };

  const handleCalculateIA = () => {
    const cost = parseSafeNumber(formData.cost);
    if (!cost) {
      toast({ title: "Custo inválido", variant: "destructive" });
      return;
    }
    const price = (Math.ceil(cost * 3) - 0.10).toFixed(2);
    const oldPrice = (Math.ceil(cost * 4) - 0.10).toFixed(2);
    setFormData(prev => ({ ...prev, price, oldPrice }));
    toast({ title: "Preços calculados!", description: "Margem de 3x aplicada com sucesso." });
  };

  const toggleCategory = (catName: string) => {
    setFormData(prev => {
      const newCats = prev.categories.includes(catName)
        ? prev.categories.filter(c => c !== catName)
        : [...prev.categories, catName];
      return { ...prev, categories: newCats };
    });
  };

  const handleSave = async () => {
    const finalMainImage = formData.image || (formData.gallery.length > 0 ? formData.gallery[0] : '');

    if (!formData.name || !formData.price || !finalMainImage || formData.categories.length === 0) {
      toast({
        title: "Campos obrigatórios",
        description: "Preencha nome, preço, imagem de capa e selecione ao menos uma categoria.",
        variant: "destructive"
      });
      return;
    }

    setLoading(true);
    const isEdit = !!product?.id;
    const productId = isEdit ? product.id : `prod-${Date.now()}`;
    const productRef = doc(db, 'products', productId);

    const fixedSizes = formData.sizes.split(',').map(s => s.trim()).filter(Boolean);
    const customSizes = sizeInput.split(',').map(s => s.trim()).filter(Boolean);
    const finalSizes = Array.from(new Set([...fixedSizes, ...customSizes]));

    // Resolve categoryId para a categoria principal selecionada
    const primaryCatName = formData.categories[0] || '';
    const primaryCat = categoriesList.find(c => c.name === primaryCatName);
    const categoryId = primaryCat?.id || null;

    const payload = {
      ...formData,
      id: productId,
      // Slug sempre do nome atual; forma anterior vira alias para o
      // link já compartilhado continuar resolvendo após renomear.
      // Só edição real (isEdit = product com id) preserva: duplicar
      // passa a cópia sem id pelo mesmo formulário e ela nasce sem
      // slug/alias do original. Campos antigos são consolidados em
      // slugAliases e limpos para não vazarem de um cadastro a outro.
      slug: productSlug(formData.name),
      slugAliases: isEdit ? preservedSlugAliases(product, formData.name) : [],
      previousSlugs: [],
      aliases: [],
      price: parseSafeNumber(formData.price),
      oldPrice: formData.oldPrice ? parseSafeNumber(formData.oldPrice) : null,
      cost: parseSafeNumber(formData.cost),
      stock: parseSafeNumber(formData.stock),
      sizes: finalSizes,
      colors: formData.colors.split(',').map(c => c.trim()).filter(c => c),
      category: primaryCatName,
      categoryId: categoryId,
      categories: formData.categories,
      image: finalMainImage,
      images: formData.gallery.length > 0 ? formData.gallery : [finalMainImage],
      variations: formData.variations,
      soldOutSizes: formData.soldOutSizes.filter(s => finalSizes.includes(s)),
      updatedAt: serverTimestamp(),
      ...(isEdit ? {} : { createdAt: serverTimestamp() })
    };

    // Custo e fornecedor vão para productsPrivate; o doc público não leva esses campos.
    const { publicData, privateData } = splitProductPayload(payload);

    try {
      await setDoc(privateProductRef(db, productId), privateData, { merge: true });
      if (isEdit) {
        await setDoc(productRef, publicData, { merge: true });
      } else {
        await setDoc(productRef, { ...publicData, createdAt: serverTimestamp() }, { merge: true });
        const displayImg = typeof finalMainImage === 'string' ? finalMainImage : finalMainImage?.url;
        await generateDemoReviews(productId, formData.name, displayImg || '');
      }

      showcases?.forEach(showcase => {
        const showcaseRef = doc(db, 'homeShowcaseSections', showcase.id);
        if (selectedShowcaseIds.has(showcase.id)) {
          updateDocumentNonBlocking(showcaseRef, { productIds: arrayUnion(productId) });
        } else {
          updateDocumentNonBlocking(showcaseRef, { productIds: arrayRemove(productId) });
        }
      });

      toast({
        title: "Produto Salvo",
        description: `${formData.name} foi processado com sucesso.`,
      });
      
      onOpenChange(false);
    } catch (e) {
      console.error("Erro ao salvar produto:", e);
      toast({ title: "Erro ao salvar", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const getImageUrl = (img: any) => typeof img === 'string' ? img : img?.url;
  
  const getOriginalUrl = (img: any) => {
    const url = typeof img === 'string' ? img : (img?.originalUrl || img?.url);
    if (url?.includes('res.cloudinary.com')) {
      return url.replace(/\/upload\/[^/]+\//, '/upload/');
    }
    return url;
  };

  const handleOpenEditor = (index: number, field: 'gallery' | 'image') => {
    setEditingImage({ index, field });
  };

  const handleFileUpload = async (maxFile: File) => {
    const file = maxFile;
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToCloudinary(file);
      setFormData(prev => ({ ...prev, image: { url, originalUrl: url } }));
      toast({ title: "Imagem carregada!" });
    } catch (error: any) {
      toast({ title: "Erro no upload", variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    
    setUploading(true);
    try {
      const newItems: any[] = [];
      for (let i = 0; i < files.length; i++) {
        const url = await uploadToCloudinary(files[i]);
        newItems.push({ url, originalUrl: url });
      }
      setFormData(prev => ({ ...prev, gallery: [...prev.gallery, ...newItems] }));
      toast({ title: "Galeria atualizada!" });
    } catch (error: any) {
      toast({ title: "Erro na galeria", variant: "destructive" });
    } finally {
      setUploading(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleVariationFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || activeVariationIndex === null) return;
    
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
      toast({ title: "Variação salva!" });
    } catch (error: any) {
      toast({ title: "Erro no upload", variant: "destructive" });
    } finally {
      setUploading(false);
      setActiveVariationIndex(null);
      if (e.target) e.target.value = '';
    }
  };

  const handleAIGenerate = async () => {
    if (!formData.name || !formData.price) {
      toast({ title: "Preencha nome e preço", variant: "destructive" });
      return;
    }
    setGeneratingAI(true);
    try {
      const res = await adminGenerateProductDescription({
        productName: formData.name,
        category: formData.categories[0] || formData.category,
        price: `R$ ${formData.price}`,
        keyFeatures: ["Modelagem exclusiva", "Dropshipping Premium"]
      });
      setFormData(prev => ({ ...prev, longDescription: res.description, description: res.description.split('.')[0] + '.' }));
      toast({ title: "Editorial Gerado!" });
    } catch (e) {
      toast({ title: "IA Indisponível", variant: "destructive" });
    } finally {
      setGeneratingAI(false);
    }
  };

  const toggleShowcaseSelection = (id: string) => {
    setSelectedShowcaseIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(id)) newSet.delete(id); else newSet.add(id);
      return newSet;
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

  const handleAddColor = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = e.currentTarget.value.trim();
      if (val) {
        let colorsArr = formData.colors.split(',').map(c => c.trim()).filter(Boolean);
        if (!colorsArr.includes(val)) {
          colorsArr.push(val);
          setFormData({ ...formData, colors: colorsArr.join(', ') });
        }
        setColorInput('');
      }
    }
  };

  const handleDragStartItem = (e: React.DragEvent, index: number) => {
    e.dataTransfer.setData('draggedIndex', index.toString());
  };

  const handleDragOverItem = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDropItem = (e: React.DragEvent, targetIndex: number) => {
    const draggedIndex = parseInt(e.dataTransfer.getData('draggedIndex'));
    if (draggedIndex === targetIndex || isNaN(draggedIndex)) return;

    const newGallery = [...formData.gallery];
    const [draggedItem] = newGallery.splice(draggedIndex, 1);
    newGallery.splice(targetIndex, 0, draggedItem);

    setFormData(prev => ({ ...prev, gallery: newGallery }));
  };

  const handleOpenChangeAttempt = (open: boolean) => {
    if (!open) {
      const isDirty = formData.name || parseSafeNumber(formData.price) > 0 || formData.description;
      if (isDirty) {
        if (confirm("Você tem alterações não salvas. Deseja sair mesmo assim?")) {
          onOpenChange(false);
        }
      } else {
        onOpenChange(false);
      }
    } else {
      onOpenChange(true);
    }
  };

  const costNum = parseSafeNumber(formData.cost);
  const priceNum = parseSafeNumber(formData.price);
  const profit = priceNum - costNum;
  const margin = costNum > 0 ? (profit / costNum) * 100 : 0;
  const marginColor = margin > 50 ? "text-green-600" : margin > 20 ? "text-yellow-600" : "text-red-600";

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChangeAttempt}>
        <DialogContent className="max-w-6xl max-h-[95vh] overflow-y-auto rounded-[3rem] p-0 border-none shadow-2xl bg-[#F4F6F8]">
          <div className="bg-[#2A1F22] p-8 text-white flex items-center justify-between sticky top-0 z-20 shadow-lg">
            <div className="flex items-center gap-6">
              <div className="h-12 w-12 rounded-xl bg-accent flex items-center justify-center text-primary"><Package className="h-6 w-6 text-primary" /></div>
              <DialogHeader>
                <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-accent/60 mb-1">NOVO CADASTRO</p>
                <DialogTitle className="text-2xl font-bold">{product ? 'Editar Peça' : 'Peça Exclusiva'}</DialogTitle>
              </DialogHeader>
            </div>
            <Button onClick={handleSave} disabled={loading} className="rounded-full px-10 h-12 bg-accent text-primary hover:brightness-110 font-bold uppercase tracking-widest text-[10px] shadow-xl border-none">
              {loading ? <Loader2 className="animate-spin h-4 w-4" /> : <Save className="mr-2 h-4 w-4" />} {product ? 'Salvar Alterações' : 'Publicar Produto'}
            </Button>
          </div>

          <div className="p-10 grid xl:grid-cols-[1fr_400px] gap-10">
            <div className="space-y-10">
              <section className="space-y-6">
                <div className="flex items-center gap-3 text-primary border-b border-gray-200 pb-3"><Layers className="h-5 w-5" /><h4 className="text-[11px] font-bold uppercase tracking-widest">Informações Vitrine</h4></div>
                <div className="grid md:grid-cols-2 gap-6">
                  <div className="md:col-span-2 space-y-2"><Label>Nome da Peça</Label><Input value={formData.name} onChange={handleNameChange} className="bg-white border-gray-200 h-12 rounded-xl" /></div>
                  
                  <div className="md:col-span-2 space-y-2">
                    <div className="flex justify-between items-center">
                      <Label>Descrição do Produto</Label>
                      <span className={cn("text-[9px] font-bold uppercase", formData.description.length > 150 ? "text-red-500" : "text-primary/40")}>
                        {formData.description.length}/150
                      </span>
                    </div>
                    <Textarea 
                      value={formData.description} 
                      onChange={e => setFormData({...formData, description: e.target.value})} 
                      placeholder="Breve descrição para a vitrine..."
                      className="bg-white border-gray-200 min-h-[100px] rounded-xl" 
                    />
                  </div>
                  
                  <div className="md:col-span-2 space-y-4">
                    <div className="flex justify-between items-center px-2">
                      <Label className="text-accent uppercase tracking-widest text-[10px] font-bold">Categorias da Peça</Label>
                      <Badge variant="outline" className="text-[9px] border-primary/10">{formData.categories.length} selecionadas</Badge>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 bg-white border border-primary/5 rounded-2xl max-h-[160px] overflow-y-auto no-scrollbar">
                      {categoriesList.map(cat => (
                        <div key={cat.id} className="flex items-center gap-2 group cursor-pointer" onClick={() => toggleCategory(cat.name)}>
                          <Checkbox 
                            id={`cat-${cat.id}`} 
                            checked={formData.categories.includes(cat.name)} 
                            onCheckedChange={() => toggleCategory(cat.name)}
                          />
                          <label htmlFor={`cat-${cat.id}`} className="text-[11px] font-medium text-primary/60 group-hover:text-primary cursor-pointer truncate">
                            {cat.name}
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2"><Label>Preço Venda (R$)</Label><Input value={formData.price} onChange={e => setFormData({...formData, price: e.target.value})} className="bg-white border-gray-200 h-12 rounded-xl" /></div>
                    <div className="space-y-2"><Label>Preço Original "De" (R$)</Label><Input value={formData.oldPrice} onChange={e => setFormData({...formData, oldPrice: e.target.value})} className="bg-white border-gray-200 h-12 rounded-xl" /></div>
                  </div>

                  <div className="md:col-span-2">
                    <div className="flex items-center justify-between p-4 bg-white rounded-xl border border-primary/5">
                      <div className="space-y-0.5">
                        <Label className="text-[11px] font-bold uppercase text-primary">Incluir na vitrine SIZE</Label>
                        <p className="text-[9px] text-muted-foreground italic">Mesmo sem desconto cadastrado, o produto aparece na página SIZE (Economize com Sofisticação) quando esta opção estiver ligada.</p>
                      </div>
                      <Switch checked={formData.showInSale} onCheckedChange={v => setFormData({...formData, showInSale: v})} />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <Label>Tamanhos Disponíveis</Label>
                    <div className="flex flex-wrap gap-2 mt-2">
                      {['PP', 'P', 'M', 'G', 'GG', 'G1', 'G2', 'G3', 'G4'].map(size => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => handleToggleSize(size)}
                          className={cn(
                            "px-4 py-2 rounded-full text-[10px] font-bold border transition-all",
                            formData.sizes.split(',').map(s => s.trim()).includes(size)
                              ? "bg-primary text-white border-primary shadow-md"
                              : "bg-white text-primary border-primary/10 hover:border-primary/40"
                          )}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                    
                    {(() => {
                      const selectedSizes = Array.from(new Set([
                        ...formData.sizes.split(',').map(s => s.trim()).filter(Boolean),
                        ...sizeInput.split(',').map(s => s.trim()).filter(Boolean),
                      ]));
                      if (!selectedSizes.length) return null;
                      return (
                        <div className="mt-4 space-y-2">
                          <Label className="text-[9px] font-bold uppercase text-primary/40 ml-2">Tamanhos esgotados</Label>
                          <div className="flex flex-wrap gap-3 p-3 bg-white border border-gray-200 rounded-xl items-center">
                            {selectedSizes.map(size => (
                              <label key={size} className="flex items-center gap-2 cursor-pointer text-xs font-bold text-primary/80">
                                <Checkbox
                                  checked={formData.soldOutSizes.includes(size)}
                                  onCheckedChange={v => setFormData(prev => ({
                                    ...prev,
                                    soldOutSizes: v ? [...prev.soldOutSizes, size] : prev.soldOutSizes.filter(s => s !== size),
                                  }))}
                                />
                                <span className={formData.soldOutSizes.includes(size) ? 'line-through text-primary/40' : ''}>{size}</span>
                              </label>
                            ))}
                          </div>
                          <p className="text-[9px] text-primary/40 ml-2">Tamanho marcado aparece riscado e não pode ser comprado, sem sair da lista.</p>
                        </div>
                      );
                    })()}

                    <div className="mt-4 space-y-2">
                      <Label className="text-[9px] font-bold uppercase text-primary/40 ml-2">Outro tamanho (opcional)</Label>
                      <div className="flex flex-wrap gap-2 p-3 bg-white border border-gray-200 rounded-xl min-h-[56px] items-center">
                        <input
                          value={sizeInput}
                          onChange={e => setSizeInput(e.target.value)}
                          placeholder="Ex: Único, 38, 40..."
                          className="flex-1 bg-transparent border-none outline-none text-xs px-2 min-w-[120px]"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <Label>Cores (Digite e aperte Enter)</Label>
                    <div className="flex flex-wrap gap-2 p-3 bg-white border border-gray-200 rounded-xl min-h-[56px] items-center">
                      {formData.colors.split(',').map(c => c.trim()).filter(Boolean).map((color, i) => (
                        <Badge key={i} className="bg-secondary text-primary hover:bg-secondary flex items-center gap-2 px-3 py-1.5 rounded-lg border border-primary/5">
                          {color}
                          <X className="h-3 w-3 cursor-pointer hover:text-red-500" onClick={() => {
                            const arr = formData.colors.split(',').map(c => c.trim()).filter(Boolean);
                            setFormData({...formData, colors: arr.filter(c => c !== color).join(', ')});
                          }} />
                        </Badge>
                      ))}
                      <input
                        value={colorInput}
                        onChange={e => setColorInput(e.target.value)}
                        onKeyDown={handleAddColor}
                        placeholder={formData.colors ? "Adicionar..." : "Ex: Rose, Off-White..."}
                        className="flex-1 bg-transparent border-none outline-none text-xs px-2 min-w-[120px]"
                      />
                    </div>
                  </div>
                </div>
              </section>

              <section className="space-y-6">
                <div className="flex items-center justify-between border-b border-gray-200 pb-3">
                  <div className="flex items-center gap-3"><ImageIcon className="h-5 w-5 text-primary" /><h4 className="text-[11px] font-bold uppercase tracking-widest">Galeria de Fotos</h4></div>
                  <Button variant="ghost" size="sm" onClick={() => galleryInputRef.current?.click()} className="h-8 text-accent text-[10px] font-bold uppercase border border-accent/20 rounded-full px-4">+ Fotos</Button>
                </div>
                <input type="file" ref={galleryInputRef} className="hidden" accept="image/*" multiple onChange={handleGalleryUpload} />
                <div className="grid grid-cols-4 md:grid-cols-6 gap-4">
                   {formData.gallery.map((img, idx) => (
                     <div 
                      key={idx} 
                      draggable
                      onDragStart={(e) => handleDragStartItem(e, idx)}
                      onDragOver={handleDragOverItem}
                      onDrop={(e) => handleDropItem(e, idx)}
                      className="relative aspect-square rounded-xl overflow-hidden bg-white border border-gray-100 group shadow-sm cursor-move active:scale-95 transition-transform"
                     >
                        <img src={getImageUrl(img)} className="w-full h-full object-cover pointer-events-none" alt="Gallery" />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1 transition-opacity z-10">
                           <button 
                             onClick={(e) => { e.stopPropagation(); handleOpenEditor(idx, 'gallery'); }} 
                             className="p-1.5 bg-blue-500 text-white rounded-md hover:scale-110 transition-transform"
                           >
                             <Pencil className="h-3 w-3" />
                           </button>
                           <button 
                             onClick={(e) => { e.stopPropagation(); setFormData(prev => ({ ...prev, gallery: prev.gallery.filter((_, i) => i !== idx) })); }} 
                             className="p-1.5 bg-red-500 text-white rounded-md hover:scale-110 transition-transform"
                           >
                             <X className="h-3 w-3" />
                           </button>
                        </div>
                        <div className="absolute top-1 left-1 p-1 bg-white/80 rounded-md opacity-0 group-hover:opacity-100">
                          <Move className="h-2.5 w-2.5 text-primary" />
                        </div>
                     </div>
                   ))}
                   {uploading && activeVariationIndex === null && <div className="aspect-square rounded-xl bg-white flex items-center justify-center border-2 border-dashed border-accent/20"><Loader2 className="h-5 w-5 animate-spin text-accent" /></div>}
                </div>
              </section>

              {/* Dados Operacionais */}
              <section className="space-y-6 bg-white p-8 rounded-[2rem] shadow-sm border border-primary/5">
                <div className="flex items-center gap-3 text-accent border-b border-primary/5 pb-3"><TrendingUp className="h-5 w-5" /><h4 className="text-[11px] font-bold uppercase tracking-widest">Dados Operacionais (Apenas Admin)</h4></div>
                <div className="grid md:grid-cols-2 gap-6">
                  <div className="md:col-span-2 space-y-2">
                    <Label>Link do Fornecedor (AliExpress, Shopee, etc)</Label>
                    <div className="relative">
                      <LinkIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-accent/40" />
                      <Input value={formData.supplierUrl} onChange={e => setFormData({...formData, supplierUrl: e.target.value})} placeholder="https://..." className="h-11 pl-12 bg-secondary/10 border-none rounded-xl" />
                    </div>
                  </div>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Custo no Fornecedor (R$)</Label>
                      <Input value={formData.cost} onChange={e => setFormData({...formData, cost: e.target.value})} placeholder="Ex: 45.00" className="h-11 bg-secondary/10 border-none rounded-xl" />
                    </div>
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      onClick={handleCalculateIA}
                      className="h-8 text-accent text-[9px] font-bold uppercase bg-accent/10 hover:bg-accent hover:text-white rounded-full px-4"
                    >
                      <Sparkles className="h-3.5 w-3.5 mr-1" /> + Calcular Preço com IA
                    </Button>
                    {costNum > 0 && priceNum > 0 && (
                      <p className={cn("text-[9px] font-bold uppercase italic ml-2", marginColor)}>
                        Lucro: R$ {profit.toFixed(2)} ({margin.toFixed(0)}%)
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label>Nome do Fornecedor</Label>
                    <Input value={formData.supplierName} onChange={e => setFormData({...formData, supplierName: e.target.value})} placeholder="Ex: Global Store" className="h-11 bg-secondary/10 border-none rounded-xl" />
                  </div>
                  <div className="md:col-span-2 space-y-2">
                    <Label>Observações Internas</Label>
                    <Textarea value={formData.internalNotes} onChange={e => setFormData({...formData, internalNotes: e.target.value})} placeholder="Ex: Tamanho chinês é menor, pedir um número a mais." className="bg-secondary/10 border-none min-h-[80px] rounded-xl p-4 text-xs italic" />
                  </div>
                </div>
              </section>

              <section className="space-y-6 bg-white p-8 rounded-[2rem] shadow-sm border border-primary/5">
                <input type="file" ref={variationInputRef} className="hidden" accept="image/*" onChange={handleVariationFileUpload} />
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3 text-accent"><Palette className="h-5 w-5" /><h4 className="text-[11px] font-bold uppercase tracking-widest">Variações por Cor</h4></div>
                  <Button variant="ghost" size="sm" onClick={() => setFormData(prev => ({ ...prev, variations: [...prev.variations, { color: '', image: '', images: [] }] }))} className="text-accent text-[9px] font-bold uppercase">+ Nova Cor</Button>
                </div>
                <div className="grid gap-4">
                  {formData.variations.map((v, i) => (
                    <div key={i} className="flex flex-wrap gap-4 items-center bg-secondary/10 p-4 rounded-2xl border border-primary/5">
                      <div 
                        className="h-16 w-12 rounded-lg overflow-hidden bg-white border border-primary/10 cursor-pointer relative group"
                        onClick={() => { setActiveVariationIndex(i); variationInputRef.current?.click(); }}
                      >
                        {v.image ? <img src={getImageUrl(v.image)} className="h-full w-full object-cover" /> : <div className="h-full w-full flex items-center justify-center opacity-20"><Upload className="h-4 w-4" /></div>}
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"><Upload className="text-white h-4 w-4" /></div>
                      </div>
                      
                      <button
                        type="button"
                        onClick={() => setGalleryPickerIndex(galleryPickerIndex === i ? null : i)}
                        className="text-[9px] font-bold uppercase text-accent underline whitespace-nowrap"
                      >
                        Fotos desta cor ({v.images?.length || 0})
                      </button>

                      <Input placeholder="Nome da Cor" value={v.color} onChange={e => {
                        const newVars = [...formData.variations];
                        newVars[i].color = e.target.value;
                        setFormData({...formData, variations: newVars});
                      }} className="h-10 text-xs bg-white border-none rounded-xl px-4 flex-1" />

                      <div className="flex items-center gap-2 shrink-0" title="Cor esgotada: aparece riscada na loja e não pode ser comprada">
                        <Label className="text-[9px] font-bold uppercase text-primary/60">Esgotada</Label>
                        <Switch
                          checked={!!v.soldOut}
                          onCheckedChange={checked => setFormData(prev => {
                            const newVars = [...prev.variations];
                            newVars[i] = { ...newVars[i], soldOut: checked };
                            return { ...prev, variations: newVars };
                          })}
                        />
                      </div>

                      <button onClick={() => setFormData(prev => ({ ...prev, variations: prev.variations.filter((_, idx) => idx !== i) }))} className="text-red-300 hover:text-red-500 p-2"><X className="h-5 w-5" /></button>
                      
                      {galleryPickerIndex === i && (
                        <div className="w-full grid grid-cols-6 gap-2 p-3 bg-white rounded-xl border border-primary/10 animate-in slide-in-from-top-2">
                          {[formData.image, ...formData.gallery].filter(Boolean).map((img, imgIdx) => {
                            const url = getImageUrl(img);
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
                                  "aspect-square rounded-md overflow-hidden border-2 transition-all relative group/item",
                                  isSelected ? "border-primary scale-95 shadow-inner" : "border-primary/10 hover:border-accent"
                                )}
                              >
                                <img src={url} className="h-full w-full object-cover" />
                                {isSelected && (
                                  <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                                    <Check className="h-4 w-4 text-white drop-shadow-md" />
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
              </section>
            </div>

            <div className="space-y-8">
              <div className="sticky top-28 space-y-8">
                <Card className="rounded-[2.5rem] bg-white shadow-xl overflow-hidden border-none">
                  <div 
                    className="aspect-[3/5] bg-gray-100 relative group cursor-pointer" 
                    onClick={() => !formData.image && fileInputRef.current?.click()}
                  >
                    {formData.image ? (
                      <>
                        <img 
                          src={getImageUrl(formData.image)} 
                          className="w-full h-full object-cover" 
                          alt="Cover"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                           <button 
                             onClick={(e) => { e.stopPropagation(); handleOpenEditor(0, 'image'); }} 
                             className="p-3 bg-blue-500 text-white rounded-full hover:scale-110 transition-transform shadow-xl"
                             title="Editar Enquadramento"
                           >
                             <Pencil className="h-4 w-4" />
                           </button>
                           <button 
                             onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }} 
                             className="p-3 bg-accent text-primary rounded-full hover:scale-110 transition-transform shadow-xl"
                             title="Trocar Foto"
                           >
                             <Upload className="h-5 w-5" />
                           </button>
                        </div>
                      </>
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-muted-foreground/30" onClick={() => fileInputRef.current?.click()}>
                        <ImageIcon className="h-12 w-12" />
                        <span className="text-[10px] font-bold mt-2">CAPA</span>
                      </div>
                    )}
                    <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleFileUpload(file);
                    }} />
                    {uploading && activeVariationIndex === null && <div className="absolute inset-0 bg-white/60 flex items-center justify-center z-30"><Loader2 className="animate-spin h-8 w-8 text-primary" /></div>}
                  </div>
                  <div className="p-6 text-center">
                    <p className="font-bold text-primary truncate">{formData.name || 'Preview'}</p>
                    <p className="text-sm font-bold text-accent">R$ {formData.price || '0,00'}</p>
                  </div>
                </Card>

                <Card className="p-8 rounded-[2rem] bg-white border-none shadow-premium space-y-4">
                   <h6 className="text-[10px] font-bold uppercase tracking-widest text-accent border-b border-primary/5 pb-2">Vitrines da Home</h6>
                   <div className="space-y-3">
                      {showcases?.map(s => (
                        <div key={s.id} className="flex items-center gap-3">
                          <Checkbox id={s.id} checked={selectedShowcaseIds.has(s.id)} onCheckedChange={() => toggleShowcaseSelection(s.id)} />
                          <Label htmlFor={s.id} className="text-[11px] font-medium text-primary/80 cursor-pointer">{s.title}</Label>
                        </div>
                      ))}
                      {!showcases?.length && <p className="text-[10px] italic text-muted-foreground">Nenhuma vitrine ativa.</p>}
                   </div>
                </Card>

                <Card className="p-8 rounded-[2.5rem] bg-primary text-white space-y-4 shadow-xl border-none">
                  <h6 className="text-[10px] font-bold uppercase tracking-widest text-accent">Configurações</h6>
                  <div className="space-y-3">
                     <div className="flex items-center justify-between"><Label className="text-white text-xs">Publicado</Label><Switch checked={formData.published} onCheckedChange={v => setFormData({...formData, published: v})} /></div>
                     <div className="flex items-center justify-between"><Label className="text-white text-xs">Destaque</Label><Switch checked={formData.featured} onCheckedChange={v => setFormData({...formData, featured: v})} /></div>
                     <div className="flex items-center justify-between"><Label className="text-white text-xs">Mais Vendido</Label><Switch checked={formData.bestseller} onCheckedChange={v => setFormData({...formData, bestseller: v})} /></div>
                  </div>
                </Card>
                
                <Button variant="outline" onClick={handleAIGenerate} disabled={generatingAI} className="w-full h-14 rounded-2xl border-accent/20 text-accent font-bold uppercase text-[10px] tracking-widest">
                  {generatingAI ? <Loader2 className="animate-spin mr-2 h-4 w-4" /> : <Sparkles className="mr-2 h-4 w-4" />} Gerar Editorial com IA
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Crop Editor */}
      <Dialog 
        open={!!editingImage} 
        onOpenChange={(o) => !o && setEditingImage(null)}
      >
        <DialogContent className="max-w-6xl p-0 overflow-hidden bg-black border-none rounded-[2rem]">
          <DialogTitle className="sr-only">Editar Enquadramento da Foto</DialogTitle>
          {editingImage && (
            <ImageCropEditorContent
              key={getOriginalUrl(editingImage.field === 'image' ? formData.image : formData.gallery[editingImage.index])}
              image={editingImage.field === 'image' ? formData.image : formData.gallery[editingImage.index]}
              isSavingExternal={false}
              onCancel={() => setEditingImage(null)}
              onSave={async (data) => {
                const { index, field } = editingImage;
                if (field === 'image') {
                  setFormData(prev => ({ ...prev, image: data }));
                } else {
                  setFormData(prev => {
                    const newGallery = [...prev.gallery];
                    newGallery[index] = data;
                    return { ...prev, gallery: newGallery };
                  });
                }
                setEditingImage(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
