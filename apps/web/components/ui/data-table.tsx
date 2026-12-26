'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable } from '@tanstack/react-table';
import type { ColumnDef, ColumnFiltersState } from '@tanstack/react-table';
import { FiArrowDown, FiArrowUp, FiChevronDown, FiChevronLeft, FiChevronRight, FiSearch } from 'react-icons/fi';
import { Button, IconButton } from './button';
import { EmptyState, ErrorState, SkeletonList } from './feedback';
import { Icon, cx } from './icon';
import { Input, Select } from './input';
import type { Option } from './input';
import { DropdownMenu } from './overlay';
import type { MenuItem } from './overlay';

export type Column<Row> = {
  key: string;
  header: string;
  render: (row: Row) => ReactNode;
  /** Makes the column sortable. */
  sort?: (row: Row) => string | number;
  numeric?: boolean;
  /** Hidden below 1100px. */
  hideMedium?: boolean;
};
/** What a list asks the server for. Without `sort`, the server chooses the order. */
export type TableQuery = { search: string; filters: Record<string, string>; sort?: { key: string; descending: boolean }; page: number; limit: number };
export const TABLE_START: TableQuery = { search: '', filters: {}, page: 1, limit: 10 };
const PAGE_SIZES = [10, 25, 50];
const TYPING_MS = 300;

export type DataTableProps<Row extends { id: string }> = {
  label: string;
  rows: Row[];
  columns: Column<Row>[];
  /** The phone card for one row. */
  mobile: (row: Row) => ReactNode;
  search?: (row: Row) => string;
  filters?: Array<{ key: string; label: string; options: Option[]; /** Not needed when the server filters. */ value?: (row: Row) => string }>;
  /** For long lists: the server searches, filters, sorts and pages, and `rows` is one page. `busy` while the next answer is on its way. */
  remote?: { query: TableQuery; onChange: (query: TableQuery) => void; total: number; busy?: boolean };
  rowMenu?: (row: Row) => MenuItem[];
  rowLabel?: (row: Row) => string;
  onRowClick?: (row: Row) => void;
  selectedId?: string;
  pageSize?: number;
  state?: 'ready' | 'loading' | 'error' | 'denied';
  onRetry?: () => void;
  empty: ReactNode;
};

/** Every list of records: search, filters, sorting, paging and a row menu. Rows become cards on phones. */
export function DataTable<Row extends { id: string }>({ label, rows, columns, mobile, search, filters = [], remote, rowMenu, rowLabel = (row) => row.id, onRowClick, selectedId, pageSize = 10, state = 'ready', onRetry, empty }: DataTableProps<Row>) {
  const t = useTranslations('table');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ColumnFiltersState>([]);
  const defs = useMemo<ColumnDef<Row>[]>(() => [
    ...columns.map((column): ColumnDef<Row> => ({ id: column.key, header: column.header, accessorFn: column.sort ?? (() => ''), cell: ({ row }) => column.render(row.original), enableSorting: Boolean(column.sort), sortDescFirst: false, enableColumnFilter: false, enableGlobalFilter: false })),
    ...filters.map((filter): ColumnDef<Row> => ({ id: `filter:${filter.key}`, accessorFn: filter.value ?? (() => ''), filterFn: 'equalsString', enableGlobalFilter: false })),
    { id: 'search', accessorFn: (row) => search?.(row) ?? '', enableColumnFilter: false },
  ], [columns, filters, search]);
  // eslint-disable-next-line react-hooks/incompatible-library -- the table object is only used in this component
  const table = useReactTable({
    data: rows, columns: defs, getRowId: (row) => row.id, state: { globalFilter: query, columnFilters: chosen }, initialState: { pagination: { pageSize } },
    onColumnFiltersChange: setChosen, globalFilterFn: 'includesString', getColumnCanGlobalFilter: (column) => column.id === 'search',
    ...(remote ? { manualFiltering: true, manualSorting: true, manualPagination: true } : {}),
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(),
  });
  const visible = table.getRowModel().rows;
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(typing.current), []);
  // The one place that knows whether the browser or the server does the work.
  // A choice made while a search is still waiting takes the search along.
  const ask = (change: Partial<TableQuery>) => { clearTimeout(typing.current); remote?.onChange({ ...remote.query, search: query.trim(), page: 1, ...change }); };
  const list = remote ? {
    total: remote.total, page: remote.query.page - 1, size: remote.query.limit,
    filtered: Boolean(query || Object.values(remote.query.filters).some(Boolean)),
    type: (value: string) => { setQuery(value); clearTimeout(typing.current); typing.current = setTimeout(() => remote.onChange({ ...remote.query, search: value.trim(), page: 1 }), TYPING_MS); },
    choice: (key: string) => remote.query.filters[key] ?? '',
    choose: (key: string, value: string) => ask({ filters: { ...remote.query.filters, [key]: value } }),
    clear: () => { setQuery(''); ask({ search: '', filters: {} }); },
    sorted: (key: string) => (remote.query.sort?.key === key ? (remote.query.sort.descending ? 'desc' as const : 'asc' as const) : false),
    sort: (key: string) => { const now = remote.query.sort; ask({ sort: now?.key !== key ? { key, descending: false } : now.descending ? undefined : { key, descending: true } }); },
    turn: (step: number) => remote.onChange({ ...remote.query, page: remote.query.page + step }),
  } : {
    total: table.getFilteredRowModel().rows.length, page: table.getState().pagination.pageIndex, size: pageSize,
    filtered: Boolean(query || chosen.length),
    type: setQuery,
    choice: (key: string) => (table.getColumn(`filter:${key}`)?.getFilterValue() as string) ?? '',
    choose: (key: string, value: string) => table.getColumn(`filter:${key}`)?.setFilterValue(value || undefined),
    clear: () => { setQuery(''); setChosen([]); },
    sorted: (key: string) => table.getColumn(key)?.getIsSorted() || false,
    sort: (key: string) => table.getColumn(key)?.toggleSorting(),
    turn: (step: number) => (step > 0 ? table.nextPage() : table.previousPage()),
  };
  const { total, filtered, clear } = list;
  const look = new Map(columns.map((column) => [column.key, cx(column.numeric && 'cq-num', column.hideMedium && 'cq-hide-md')]));
  const menu = (row: Row) => rowMenu && <DropdownMenu label={t('actionsFor', { name: rowLabel(row) })} items={rowMenu(row)} />;

  return (
    <div className="cq-ui cq-tablewrap">
      {(search || filters.length > 0) && <div className="cq-toolbar">
        {search && <Input className="cq-search" size="sm" icon={FiSearch} type="search" aria-label={t('searchIn', { name: label })} placeholder={t('search')} value={query} onChange={(event) => list.type(event.target.value)} />}
        {filters.map((filter) => <Select key={filter.key} size="sm" aria-label={filter.label} value={list.choice(filter.key)} onChange={(event) => list.choose(filter.key, event.target.value)} options={[{ value: '', label: filter.label }, ...filter.options]} />)}
        {filtered && <Button type="button" size="sm" variant="ghost" onClick={clear}>{t('clear')}</Button>}
      </div>}
      {state === 'loading' ? <SkeletonList rows={6} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={onRetry} />
        : !total ? filtered && (remote || rows.length) ? <EmptyState icon={FiSearch} title={t('noMatchTitle')} action={<Button type="button" variant="secondary" onClick={clear}>{t('clearFilters')}</Button>}>{t('noMatchText')}</EmptyState> : empty
        : <>
          <div className="cq-tablescroll" aria-busy={remote?.busy || undefined}><table className="cq-table" aria-label={label}>
            <thead><tr>{table.getFlatHeaders().filter((header) => look.has(header.id)).map((header) => { const sorted = list.sorted(header.id); return <th key={header.id} className={look.get(header.id)} aria-sort={sorted ? (sorted === 'desc' ? 'descending' : 'ascending') : undefined}>{header.column.getCanSort() ? <button type="button" onClick={() => list.sort(header.id)}>{flexRender(header.column.columnDef.header, header.getContext())}<Icon as={sorted === 'desc' ? FiArrowDown : sorted ? FiArrowUp : FiChevronDown} small /></button> : flexRender(header.column.columnDef.header, header.getContext())}</th>; })}{rowMenu && <th><span className="cq-sr">{t('actions')}</span></th>}</tr></thead>
            <tbody>{visible.map((row) => <tr key={row.id} data-click={onRowClick ? '' : undefined} data-selected={row.id === selectedId || undefined} onClick={() => onRowClick?.(row.original)}>{row.getVisibleCells().filter((cell) => look.has(cell.column.id)).map((cell) => <td key={cell.id} className={look.get(cell.column.id)}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}{rowMenu && <td className="w-12">{menu(row.original)}</td>}</tr>)}</tbody>
          </table></div>
          <ul className="cq-cards" aria-label={label} aria-busy={remote?.busy || undefined}>{visible.map((row) => <li key={row.id}><div className="cq-grow">{mobile(row.original)}</div>{menu(row.original)}</li>)}</ul>
          <div className="cq-tablefoot"><span aria-live="polite">{t('range', { from: list.page * list.size + 1, to: list.page * list.size + visible.length, total })}</span><div className="cq-row" data-nowrap>{remote && <Select size="sm" aria-label={t('pageSize')} value={String(list.size)} onChange={(event) => remote.onChange({ ...remote.query, limit: Number(event.target.value), page: 1 })} options={PAGE_SIZES.map((size) => ({ value: String(size), label: t('perPage', { count: size }) }))} />}<IconButton className="disabled:opacity-35" icon={FiChevronLeft} label={t('previous')} size="sm" disabled={!list.page} onClick={() => list.turn(-1)} /><IconButton className="disabled:opacity-35" icon={FiChevronRight} label={t('next')} size="sm" disabled={(list.page + 1) * list.size >= total} onClick={() => list.turn(1)} /></div></div>
        </>}
    </div>
  );
}
