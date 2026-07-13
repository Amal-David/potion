import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Columns3,
  List,
  LoaderCircle,
  Plus,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import type {
  CollectionDetail,
  CollectionProperty,
  CollectionPropertyType,
  CollectionRow,
  CollectionSelectOption,
  CollectionValue,
  CollectionView,
  CollectionViewType,
  PageSummary,
} from "../shared/contracts";
import { api, ApiRequestError } from "./api";

const VIEW_TYPES: Array<{ type: CollectionViewType; label: string; icon: typeof Table2 }> = [
  { type: "table", label: "Table", icon: Table2 },
  { type: "list", label: "List", icon: List },
  { type: "board", label: "Board", icon: Columns3 },
];

function message(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

function compareValues(left: CollectionValue | undefined, right: CollectionValue | undefined): number {
  if (left === right) return 0;
  if (left === null || left === undefined || left === "") return 1;
  if (right === null || right === undefined || right === "") return -1;
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "boolean" && typeof right === "boolean") return Number(left) - Number(right);
  return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
}

export function filterAndSortCollectionRows(rows: CollectionRow[], view: CollectionView): CollectionRow[] {
  const filtered = view.config.filter ? rows.filter((row) => {
    const filter = view.config.filter!;
    const value = row.values[filter.propertyId];
    if (filter.operator === "is_empty") return value === undefined || value === null || value === "";
    if (filter.operator === "is_not_empty") return value !== undefined && value !== null && value !== "";
    if (filter.operator === "contains") return String(value ?? "").toLocaleLowerCase().includes(String(filter.value ?? "").toLocaleLowerCase());
    const equal = compareValues(value, filter.value) === 0;
    return filter.operator === "equals" ? equal : !equal;
  }) : rows;
  if (!view.config.sort) return filtered;
  const sort = view.config.sort;
  return [...filtered].sort((left, right) => {
    const leftValue = sort.propertyId === "title" ? left.page.title : sort.propertyId === "updatedAt" ? left.updatedAt : left.values[sort.propertyId];
    const rightValue = sort.propertyId === "title" ? right.page.title : sort.propertyId === "updatedAt" ? right.updatedAt : right.values[sort.propertyId];
    const comparison = compareValues(leftValue, rightValue);
    return sort.direction === "asc" ? comparison : -comparison;
  });
}

export function groupCollectionRows(rows: CollectionRow[], property: CollectionProperty | undefined): Array<{ id: string; name: string; rows: CollectionRow[] }> {
  if (!property || property.type !== "select") return [{ id: "uncategorized", name: "Uncategorized", rows }];
  const groups = property.options.map((option) => ({ ...option, rows: rows.filter((row) => row.values[property.id] === option.id) }));
  groups.push({ id: "uncategorized", name: "Uncategorized", rows: rows.filter((row) => !property.options.some((option) => option.id === row.values[property.id])) });
  return groups;
}

function displayValue(property: CollectionProperty, value: CollectionValue | undefined): string {
  if (value === undefined || value === null || value === "") return "Empty";
  if (property.type === "checkbox") return value === true ? "Checked" : "Unchecked";
  if (property.type === "select") return property.options.find((option) => option.id === value)?.name ?? "Empty";
  return String(value);
}

function PropertyEditor({ property, value, readOnly, onCommit }: {
  property: CollectionProperty;
  value: CollectionValue | undefined;
  readOnly: boolean;
  onCommit: (value: CollectionValue) => void;
}) {
  if (readOnly) return <span className={`collection-value value-${property.type}`}>{property.type === "checkbox" && value === true ? <Check size={13} /> : null}{displayValue(property, value)}</span>;
  if (property.type === "checkbox") return <label className="collection-checkbox"><input type="checkbox" checked={value === true} onChange={(event) => onCommit(event.target.checked)} /><span><Check size={12} /></span></label>;
  if (property.type === "select") return <select className="collection-cell-input" aria-label={property.name} value={typeof value === "string" ? value : ""} onChange={(event) => onCommit(event.target.value || null)}><option value="">Empty</option>{property.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select>;
  const inputType = property.type === "number" ? "number" : property.type === "date" ? "date" : property.type === "url" ? "url" : "text";
  return <input
    className="collection-cell-input"
    type={inputType}
    aria-label={property.name}
    defaultValue={typeof value === "string" || typeof value === "number" ? value : ""}
    onBlur={(event) => {
      const next = event.target.value;
      if (property.type === "number") onCommit(next === "" ? null : Number(next));
      else onCommit(next || null);
    }}
  />;
}

function AddPropertyPopover({ onClose, onAdd }: { onClose: () => void; onAdd: (input: { name: string; type: CollectionPropertyType; options?: CollectionSelectOption[] }) => Promise<void> }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<CollectionPropertyType>("text");
  const [options, setOptions] = useState("Not started, In progress, Done");
  const [saving, setSaving] = useState(false);
  return <div className="collection-property-popover" role="dialog" aria-label="Add property">
    <div className="collection-popover-heading"><strong>Add property</strong><button type="button" title="Close" aria-label="Close" onClick={onClose}><X size={14} /></button></div>
    <label><span>Name</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoFocus /></label>
    <label><span>Type</span><select value={type} onChange={(event) => setType(event.target.value as CollectionPropertyType)}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">Select</option><option value="checkbox">Checkbox</option><option value="url">URL</option></select></label>
    {type === "select" ? <label><span>Options</span><input value={options} onChange={(event) => setOptions(event.target.value)} placeholder="Todo, Doing, Done" /></label> : null}
    <button type="button" className="notion-primary" disabled={!name.trim() || saving} onClick={() => {
      setSaving(true);
      const selectOptions = type === "select" ? options.split(",").map((option) => option.trim()).filter(Boolean).map((option) => ({ id: crypto.randomUUID(), name: option })) : undefined;
      void onAdd({ name: name.trim(), type, options: selectOptions }).then(onClose).finally(() => setSaving(false));
    }}>{saving ? "Adding..." : "Add property"}</button>
  </div>;
}

function CollectionTable({ rows, properties, canEdit, onOpenPage, onUpdateRow, onRemoveRow }: {
  rows: CollectionRow[];
  properties: CollectionProperty[];
  canEdit: boolean;
  onOpenPage: (pageId: string) => void;
  onUpdateRow: (row: CollectionRow, input: { title?: string; values?: Record<string, CollectionValue> }) => void;
  onRemoveRow: (row: CollectionRow) => void;
}) {
  const columns = `minmax(260px, 1.5fr) repeat(${properties.length}, minmax(160px, 1fr)) 36px`;
  return <div className="collection-table-scroll"><div className="collection-table" style={{ gridTemplateColumns: columns }}>
    <div className="collection-table-head title-column">Name</div>
    {properties.map((property) => <div className="collection-table-head" key={property.id}>{property.name}</div>)}
    <div className="collection-table-head" />
    {rows.map((row) => <div className="collection-table-row" style={{ gridTemplateColumns: columns }} key={row.id}>
      <div className="collection-title-cell">{canEdit ? <input aria-label="Row name" defaultValue={row.page.title} onBlur={(event) => { const title = event.target.value.trim(); if (title && title !== row.page.title) onUpdateRow(row, { title }); }} /> : <span>{row.page.title}</span>}<button type="button" title="Open page" aria-label={`Open ${row.page.title}`} onClick={() => onOpenPage(row.page.id)}><ArrowUpRight size={13} /></button></div>
      {properties.map((property) => <div className="collection-table-cell" key={property.id}><PropertyEditor property={property} value={row.values[property.id]} readOnly={!canEdit} onCommit={(value) => onUpdateRow(row, { values: { [property.id]: value } })} /></div>)}
      <div className="collection-row-action">{canEdit ? <button type="button" title="Remove row" aria-label={`Remove ${row.page.title}`} onClick={() => onRemoveRow(row)}><Trash2 size={13} /></button> : null}</div>
    </div>)}
  </div></div>;
}

function CollectionList({ rows, properties, onOpenPage }: { rows: CollectionRow[]; properties: CollectionProperty[]; onOpenPage: (pageId: string) => void }) {
  return <div className="collection-list">{rows.map((row) => <button type="button" key={row.id} onClick={() => onOpenPage(row.page.id)}><span className="collection-list-title"><strong>{row.page.title}</strong><small>Page</small></span><span className="collection-list-values">{properties.map((property) => <span key={property.id}><small>{property.name}</small>{displayValue(property, row.values[property.id])}</span>)}</span><ArrowUpRight size={14} /></button>)}</div>;
}

function CollectionBoard({ rows, properties, groupProperty, canEdit, onOpenPage, onUpdateRow }: {
  rows: CollectionRow[];
  properties: CollectionProperty[];
  groupProperty: CollectionProperty | undefined;
  canEdit: boolean;
  onOpenPage: (pageId: string) => void;
  onUpdateRow: (row: CollectionRow, input: { values?: Record<string, CollectionValue> }) => void;
}) {
  return <div className="collection-board">{groupCollectionRows(rows, groupProperty).map((group) => <section className="collection-board-column" key={group.id}><header><strong>{group.name}</strong><span>{group.rows.length}</span></header><div>{group.rows.map((row) => <article className="collection-board-card" key={row.id}><button type="button" className="collection-card-title" onClick={() => onOpenPage(row.page.id)}>{row.page.title}<ArrowUpRight size={12} /></button><div className="collection-card-values">{properties.filter((property) => property.id !== groupProperty?.id).slice(0, 3).map((property) => <span key={property.id}><small>{property.name}</small>{displayValue(property, row.values[property.id])}</span>)}</div>{canEdit && groupProperty ? <select aria-label={`Move ${row.page.title}`} value={typeof row.values[groupProperty.id] === "string" ? String(row.values[groupProperty.id]) : ""} onChange={(event) => onUpdateRow(row, { values: { [groupProperty.id]: event.target.value || null } })}><option value="">Uncategorized</option>{groupProperty.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select> : null}</article>)}</div></section>)}</div>;
}

export function CollectionSurface({ collectionId, canEdit, onOpenPage, onPageChange, onPageArchived, onCollectionChange }: {
  collectionId: string;
  canEdit: boolean;
  onOpenPage: (pageId: string) => void;
  onPageChange: (page: PageSummary) => void;
  onPageArchived: (pageId: string) => void;
  onCollectionChange: (collection: CollectionDetail) => void;
}) {
  const [collection, setCollection] = useState<CollectionDetail | null>(null);
  const [rows, setRows] = useState<CollectionRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [creatingRow, setCreatingRow] = useState(false);
  const [addingProperty, setAddingProperty] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    void Promise.all([api.getCollection(collectionId), api.listCollectionRows(collectionId)]).then(([detail, page]) => {
      if (!current) return;
      setCollection(detail);
      setRows(page.rows);
      setNextCursor(page.nextCursor);
      setActiveViewId(detail.views[0]?.id ?? null);
      onCollectionChange(detail);
    }).catch((loadError) => current && setError(message(loadError))).finally(() => current && setLoading(false));
    return () => { current = false; };
  }, [collectionId, onCollectionChange]);

  const activeView = collection?.views.find((view) => view.id === activeViewId) ?? collection?.views[0];
  const visibleProperties = useMemo(() => {
    if (!collection || !activeView) return [];
    const requested = activeView.config.visiblePropertyIds.map((id) => collection.properties.find((property) => property.id === id)).filter((property): property is CollectionProperty => Boolean(property));
    return requested.length ? requested : collection.properties;
  }, [activeView, collection]);
  const visibleRows = useMemo(() => activeView ? filterAndSortCollectionRows(rows, activeView) : rows, [activeView, rows]);
  const groupProperty = collection?.properties.find((property) => property.id === activeView?.config.groupPropertyId) ?? collection?.properties.find((property) => property.type === "select");

  const mergeCollection = (detail: CollectionDetail) => { setCollection(detail); onCollectionChange(detail); };
  const updateRow = (row: CollectionRow, input: { title?: string; values?: Record<string, CollectionValue> }) => {
    setError("");
    void api.updateCollectionRow(collectionId, row.id, input).then((updated) => {
      setRows((current) => current.map((item) => item.id === updated.id ? updated : item));
      onPageChange(updated.page);
    }).catch((updateError) => setError(message(updateError)));
  };
  const switchView = (type: CollectionViewType) => {
    const existing = collection?.views.find((view) => view.type === type);
    if (existing) { setActiveViewId(existing.id); return; }
    if (!collection || !canEdit) return;
    setError("");
    void api.createCollectionView(collection.id, { name: VIEW_TYPES.find((view) => view.type === type)!.label, type }).then((view) => {
      const updated = { ...collection, views: [...collection.views, view] };
      mergeCollection(updated);
      setActiveViewId(view.id);
    }).catch((viewError) => setError(message(viewError)));
  };

  if (loading) return <main className="collection-view"><div className="collection-loading"><LoaderCircle size={17} className="spin" /> Opening collection</div></main>;
  if (!collection || !activeView) return <main className="collection-view"><div className="collection-empty">{error || "Collection not found"}</div></main>;
  return <main className="collection-view">
    <div className="collection-heading">
      <input className="collection-title" aria-label="Collection name" value={collection.name} readOnly={!canEdit} onChange={(event) => setCollection({ ...collection, name: event.target.value })} onBlur={() => { if (collection.name.trim()) void api.updateCollection(collection.id, { name: collection.name.trim() }).then(mergeCollection).catch((updateError) => setError(message(updateError))); }} />
      <span>{collection.rowCount || rows.length} items</span>
    </div>
    <div className="collection-toolbar">
      <div className="collection-view-tabs" role="tablist" aria-label="Collection views">{VIEW_TYPES.map(({ type, label, icon: Icon }) => {
        const available = canEdit || collection.views.some((view) => view.type === type);
        return available ? <button type="button" role="tab" aria-selected={activeView.type === type} className={activeView.type === type ? "is-active" : ""} key={type} onClick={() => switchView(type)}><Icon size={14} />{label}</button> : null;
      })}</div>
      <div className="collection-toolbar-actions">{canEdit ? <div className="collection-add-property-wrap"><button type="button" title="Add property" onClick={() => setAddingProperty((open) => !open)}><Plus size={14} /> Property</button>{addingProperty ? <AddPropertyPopover onClose={() => setAddingProperty(false)} onAdd={async (input) => {
        const property = await api.createCollectionProperty(collection.id, input);
        const properties = [...collection.properties, property];
        const currentView = collection.views.find((view) => view.id === activeView.id)!;
        const config = { ...currentView.config, visiblePropertyIds: properties.map((item) => item.id) };
        const updatedView = await api.updateCollectionView(collection.id, currentView.id, { config });
        mergeCollection({ ...collection, properties, views: collection.views.map((view) => view.id === updatedView.id ? updatedView : view) });
      }} /> : null}</div> : null}{canEdit ? <button type="button" className="notion-primary" disabled={creatingRow} onClick={() => { setCreatingRow(true); setError(""); void api.createCollectionRow(collection.id, { title: "New item" }).then((row) => { setRows((current) => [...current, row]); onPageChange(row.page); mergeCollection({ ...collection, rowCount: collection.rowCount + 1 }); }).catch((createError) => setError(message(createError))).finally(() => setCreatingRow(false)); }}><Plus size={14} /> New</button> : null}</div>
    </div>
    {error ? <div className="collection-error" role="status">{error}<button type="button" title="Dismiss" aria-label="Dismiss" onClick={() => setError("")}><X size={13} /></button></div> : null}
    <section className="collection-content">
      {activeView.type === "table" ? <CollectionTable rows={visibleRows} properties={visibleProperties} canEdit={canEdit} onOpenPage={onOpenPage} onUpdateRow={updateRow} onRemoveRow={(row) => { void api.deleteCollectionRow(collection.id, row.id).then(() => { setRows((current) => current.filter((item) => item.id !== row.id)); onPageArchived(row.page.id); mergeCollection({ ...collection, rowCount: Math.max(0, collection.rowCount - 1) }); }).catch((removeError) => setError(message(removeError))); }} /> : null}
      {activeView.type === "list" ? <CollectionList rows={visibleRows} properties={visibleProperties} onOpenPage={onOpenPage} /> : null}
      {activeView.type === "board" ? <CollectionBoard rows={visibleRows} properties={visibleProperties} groupProperty={groupProperty} canEdit={canEdit} onOpenPage={onOpenPage} onUpdateRow={updateRow} /> : null}
      {!visibleRows.length ? <div className="collection-empty">No items in this view</div> : null}
    </section>
    {nextCursor ? <button type="button" className="collection-load-more" disabled={loadingMore} onClick={() => { setLoadingMore(true); void api.listCollectionRows(collection.id, nextCursor).then((page) => { setRows((current) => [...current, ...page.rows]); setNextCursor(page.nextCursor); }).catch((loadError) => setError(message(loadError))).finally(() => setLoadingMore(false)); }}>{loadingMore ? "Loading..." : "Load more"}</button> : null}
  </main>;
}
