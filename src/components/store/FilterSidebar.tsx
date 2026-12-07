"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface CategoryItem { id: string; slug: string; name_et: string; children?: CategoryItem[]; }

const QUICK_FILTERS = [
  { key: "all" },
  { key: "new", param: "sort", value: "newest" },
  { key: "estonian", param: "origin", value: "estonian" },
  { key: "foreign", param: "origin", value: "foreign" },
  { key: "sale", param: "sale", value: "true" },
  { key: "upcoming", param: "upcoming", value: "true" },
] as const;

const QUICK_LABELS: Record<string, string> = {
  all: "Näita kõiki",
  new: "Uued raamatud",
  estonian: "Eesti autorid",
  foreign: "Välismaa autorid",
  sale: "Soodus",
  upcoming: "Ilmumas",
};

const ARCHIVE_FILTER = { key: "archive", param: "archive", value: "true", label: "Arhiiv / läbi müüdud" } as const;

function getSelectedCategories(currentParams: Record<string, string | string[] | undefined>): string[] {
  const cat = currentParams.category;
  if (!cat) return [];
  if (Array.isArray(cat)) return cat;
  return [cat];
}

function getAllChildSlugs(cat: CategoryItem): string[] {
  if (!cat.children?.length) return [];
  const slugs: string[] = [];
  for (const child of cat.children) {
    slugs.push(child.slug);
    slugs.push(...getAllChildSlugs(child));
  }
  return slugs;
}

export function FilterSidebar({ categories, currentParams }: {
  categories: CategoryItem[];
  currentParams: Record<string, string | string[] | undefined>;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const openButton = openButtonRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = drawerRef.current?.querySelectorAll<HTMLElement>('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])');
    focusable?.[0]?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setIsOpen(false);
      if (event.key !== "Tab" || !focusable?.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      openButton?.focus();
    };
  }, [isOpen]);

  const selectedCategories = getSelectedCategories(currentParams);

  function buildUrl(updates: Record<string, string | undefined>) {
    const params = new URLSearchParams();
    const merged: Record<string, string | string[] | undefined> = { ...currentParams };
    Object.entries(updates).forEach(([k, v]) => {
      if (v === undefined) {
        delete merged[k];
      } else {
        merged[k] = v;
      }
    });
    Object.entries(merged).forEach(([k, v]) => {
      if (k === "page") return;
      if (Array.isArray(v)) {
        v.forEach((val) => params.append(k, val));
      } else if (typeof v === "string") {
        params.set(k, v);
      }
    });
    return `/raamatud?${params.toString()}`;
  }

  function buildCategoryUrl(catSlugs: string[]) {
    const params = new URLSearchParams();
    Object.entries(currentParams).forEach(([k, v]) => {
      if (k === "category" || k === "page") return;
      if (typeof v === "string") params.set(k, v);
    });
    catSlugs.forEach((c) => params.append("category", c));
    return `/raamatud?${params.toString()}`;
  }

  function toggleQuickFilter(f: (typeof QUICK_FILTERS)[number]) {
    if (f.key === "all") { router.push("/raamatud"); return; }
    const cur = currentParams[f.param!];
    router.push(typeof cur === "string" && cur === f.value ? buildUrl({ [f.param!]: undefined }) : buildUrl({ [f.param!]: f.value }));
  }

  function isQuickActive(f: (typeof QUICK_FILTERS)[number]) {
    if (f.key === "all") {
      return !currentParams.origin
        && !currentParams.sale
        && !currentParams.upcoming
        && !currentParams.kass
        && !currentParams.archive
        && !currentParams.archived
        && selectedCategories.length === 0
        && (!currentParams.sort || currentParams.sort === "newest");
    }
    return f.param ? currentParams[f.param] === f.value : false;
  }

  const archiveActive = currentParams.archive === ARCHIVE_FILTER.value || currentParams.archived === ARCHIVE_FILTER.value;

  function toggleArchiveFilter() {
    router.push(archiveActive ? buildUrl({ archive: undefined, archived: undefined }) : buildUrl({ archive: ARCHIVE_FILTER.value }));
  }

  function handleCategoryToggle(cat: CategoryItem, parent?: CategoryItem) {
    let newSelected: string[];

    if (parent && !cat.children?.length) {
      // Alamkategooria. Kui vanem on valitud, katab see juba kõiki alamategooriaid —
      // ühe maha võtmisel asendame vanema kõigi teiste alamatega, et valik päriselt
      // kitseneks (muidu jääks vanem selle ikkagi sisse).
      if (selectedCategories.includes(cat.slug)) {
        if (selectedCategories.includes(parent.slug)) {
          newSelected = selectedCategories.filter((s) => s !== parent.slug && s !== cat.slug);
          for (const sibling of getAllChildSlugs(parent)) {
            if (sibling !== cat.slug && !newSelected.includes(sibling)) newSelected.push(sibling);
          }
        } else {
          newSelected = selectedCategories.filter((s) => s !== cat.slug);
        }
      } else if (selectedCategories.includes(parent.slug)) {
        newSelected = selectedCategories;
      } else {
        newSelected = [...selectedCategories, cat.slug];
      }
    } else {
      // Juur- või lehtkategooria: lülita terve haru (vanem + kõik alamad) korraga.
      // Vanem peab olema kaasas, sest osa tooteid on seotud ainult vanemaga.
      const group = cat.children?.length ? [cat.slug, ...getAllChildSlugs(cat)] : [cat.slug];
      const allSelected = group.every((s) => selectedCategories.includes(s));
      newSelected = allSelected
        ? selectedCategories.filter((s) => !group.includes(s))
        : [...selectedCategories, ...group.filter((s) => !selectedCategories.includes(s))];
    }

    router.push(buildCategoryUrl(newSelected));
  }

  return (
    <>
      <button ref={openButtonRef} className="hidden max-[880px]:inline-flex items-center gap-[8px] h-[44px] px-[15px] border border-ink bg-panel font-bold"
        aria-expanded={isOpen} aria-controls="catalogue-filters"
        onClick={() => setIsOpen(true)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        Filtrid
      </button>

      {isOpen && <button type="button" aria-label="Sulge filtrid" className="fixed inset-0 z-35 bg-[rgba(0,0,0,.42)] max-[880px]:block hidden" onClick={() => setIsOpen(false)} />}

      <aside ref={drawerRef} id="catalogue-filters" className={`sticky top-[116px] self-start pr-[26px] bg-[#fffaf3] p-5
        max-h-[calc(100vh-136px)] overflow-y-auto overscroll-contain
        max-[880px]:fixed max-[880px]:z-40 max-[880px]:inset-y-0 max-[880px]:left-0 max-[880px]:max-h-none
        max-[880px]:w-[min(88vw,340px)] max-[880px]:bg-paper max-[880px]:border-0 max-[880px]:overflow-auto
        ${isOpen ? "max-[880px]:translate-x-0 max-[880px]:visible" : "max-[880px]:-translate-x-[105%] max-[880px]:invisible"} max-[880px]:transition-transform max-[880px]:duration-[250ms] max-[880px]:p-6`}>
        <div className="flex justify-between items-center mb-[18px]">
          <h2 className="text-xl font-heading">Filtrid</h2>
          <div className="flex items-center gap-2">
            <button onClick={() => { router.push("/raamatud"); if (isOpen) setIsOpen(false); }} className="bg-transparent text-accent font-bold text-[13px]">Tühista</button>
            <button onClick={() => setIsOpen(false)} className="w-[44px] h-[44px] border border-line bg-panel grid place-items-center hidden max-[880px]:grid" aria-label="Sulge filtrid">×</button>
          </div>
        </div>

        <div className="grid gap-[4px] mb-[22px] pb-[22px] border-b border-line">
          {QUICK_FILTERS.map((f) => {
            const active = isQuickActive(f);
            return (
              <button key={f.key} onClick={() => toggleQuickFilter(f)}
                aria-pressed={active}
                className={`flex items-center gap-[10px] p-[8px_6px] bg-transparent text-left font-bold cursor-pointer hover:bg-soft transition-colors text-[#333] ${active ? "" : ""}`}>
                <span className={`w-[18px] h-[18px] border grid place-items-center flex-shrink-0 ${active ? "bg-ink border-ink" : "border-[#8e969b]"}`}>
                  {active && <span className="w-[9px] h-[5px] border-l-[2px] border-b-[2px] border-white -rotate-45 -translate-y-px" />}
                </span>
                {QUICK_LABELS[f.key]}
              </button>
            );
          })}
        </div>

        {categories.map((cat) => (
          <CategoryTreeGroup key={cat.id} category={cat} selectedCategories={selectedCategories}
            onToggle={(c, parent) => handleCategoryToggle(c, parent)} />
        ))}

        {/* Arhiivifilter paneeli kõige lõpus */}
        <div className="grid gap-[4px] mt-[22px] pt-[22px] border-t border-line">
          <button onClick={toggleArchiveFilter}
            aria-pressed={archiveActive}
            className="flex items-center gap-[10px] p-[8px_6px] bg-transparent text-left font-bold cursor-pointer hover:bg-soft transition-colors text-[#333]">
            <span className={`w-[18px] h-[18px] border grid place-items-center flex-shrink-0 ${archiveActive ? "bg-ink border-ink" : "border-[#8e969b]"}`}>
              {archiveActive && <span className="w-[9px] h-[5px] border-l-[2px] border-b-[2px] border-white -rotate-45 -translate-y-px" />}
            </span>
            {ARCHIVE_FILTER.label}
          </button>
        </div>
      </aside>
    </>
  );
}

function CategoryTreeGroup({ category, selectedCategories, onToggle }: {
  category: CategoryItem;
  selectedCategories: string[];
  onToggle: (cat: CategoryItem, parent?: CategoryItem) => void;
}) {
  const hasChildren = !!category.children?.length;
  const childSlugs = hasChildren ? getAllChildSlugs(category) : [];
  // Vanem ise kuulub valikusse: osa tooteid on seotud ainult juurkategooriaga.
  const effectiveSlugs = hasChildren ? [category.slug, ...childSlugs] : [category.slug];
  const selectedCount = effectiveSlugs.filter((s) => selectedCategories.includes(s)).length;
  const isChecked = effectiveSlugs.length > 0 && selectedCount === effectiveSlugs.length;
  const isIndeterminate = selectedCount > 0 && selectedCount < effectiveSlugs.length;
  const isActive = isChecked || isIndeterminate;

  const [isOpen, setIsOpen] = useState(isActive);

  return (
    <div className="border-b border-line">
      <div className="flex items-center">
        <button onClick={() => onToggle(category)} role="checkbox" aria-checked={isChecked ? "true" : isIndeterminate ? "mixed" : "false"}
          aria-label={category.name_et}
          className="flex-shrink-0 w-[18px] h-[18px] border grid place-items-center bg-transparent cursor-pointer mr-[8px]"
          style={{ borderColor: isActive ? "#333" : "#8e969b", backgroundColor: isActive ? "#333" : "transparent" }}>
          {isIndeterminate && <span className="w-[8px] h-[2px] bg-white" />}
          {isChecked && <span className="w-[9px] h-[5px] border-l-[2px] border-b-[2px] border-white -rotate-45 -translate-y-px" />}
        </button>
        <button onClick={() => { if (hasChildren) setIsOpen(!isOpen); else onToggle(category); }}
          aria-expanded={hasChildren ? isOpen : undefined}
          className={`flex-1 py-[15px] px-1 flex justify-between text-left font-extrabold bg-transparent cursor-pointer hover:text-accent ${isActive ? "text-accent" : ""}`}>
          {category.name_et}{hasChildren && <span>{isOpen ? "−" : "+"}</span>}
        </button>
      </div>
      {isOpen && hasChildren && (
        <div className="pb-3 pl-[28px] grid">
          {category.children!.map((child) => {
            const childActive = selectedCategories.includes(child.slug);
            return (
              <div key={child.id} className="flex items-center">
                <button onClick={() => onToggle(child, category)} role="checkbox" aria-checked={childActive}
                  aria-label={child.name_et}
                  className="flex-shrink-0 w-[18px] h-[18px] border grid place-items-center bg-transparent cursor-pointer mr-[8px]"
                  style={{ borderColor: childActive ? "#333" : "#8e969b", backgroundColor: childActive ? "#333" : "transparent" }}>
                  {childActive && <span className="w-[9px] h-[5px] border-l-[2px] border-b-[2px] border-white -rotate-45 -translate-y-px" />}
                </button>
                <button onClick={() => onToggle(child, category)}
                  className={`flex-1 py-[7px] px-2 text-left bg-transparent cursor-pointer transition-colors
                    ${childActive ? "text-ink font-bold bg-soft" : "text-muted hover:text-ink hover:font-bold hover:bg-soft"}`}>
                  {child.name_et}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
