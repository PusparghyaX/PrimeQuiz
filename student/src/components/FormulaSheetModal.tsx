import { useEffect, useMemo, useState } from 'react';
import { BookMarked, Search, X } from 'lucide-react';
import { FORMULA_SHEET_ITEMS } from '../data/formulaSheet';
import type { FormulaItem } from '../types';
import { MathText } from './MathText';
import { Modal } from './Modal';

interface FormulaSheetModalProps {
  open: boolean;
  onClose: () => void;
  defaultCategory?: FormulaItem['category'] | 'All';
}

const CATEGORIES: ('All' | FormulaItem['category'])[] = [
  'All',
  'Physics',
  'Chemistry',
  'Mathematics',
  'Constants',
];

export function FormulaSheetModal({
  open,
  onClose,
  defaultCategory = 'All',
}: FormulaSheetModalProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'All' | FormulaItem['category']>(defaultCategory);

  // Re-sync to the subject's default category every time the sheet opens,
  // not just on first mount.
  useEffect(() => {
    if (open) setCategory(defaultCategory);
  }, [open, defaultCategory]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FORMULA_SHEET_ITEMS.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.expression.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Formula Sheet and Constants"
      maxWidthClass="max-w-2xl"
    >
      <div className="flex flex-col min-h-0 max-h-[85dvh]">
        <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
              <BookMarked className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">Formula Sheet &amp; Constants</h2>
              <p className="text-xs text-stone-500">Quick reference available during the exam</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close formula sheet"
            className="w-8 h-8 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-100 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-stone-100 bg-stone-50 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search formula, symbol, or constant..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-stone-200 bg-white text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  category === cat
                    ? 'bg-teal-700 text-white'
                    : 'bg-white border border-stone-200 text-stone-600 hover:text-stone-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
          {filtered.length === 0 ? (
            <div className="text-center py-10 text-sm text-stone-500">
              No matching formulas found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-stone-200 bg-white p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-stone-900">{item.name}</span>
                  <span className="text-[11px] font-semibold text-stone-500">{item.category}</span>
                </div>
                <div className="font-mono text-sm font-semibold text-teal-800 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2 overflow-x-auto">
                  <MathText text={item.expression} />
                </div>
                <p className="text-xs text-stone-600 leading-relaxed">{item.notes}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
