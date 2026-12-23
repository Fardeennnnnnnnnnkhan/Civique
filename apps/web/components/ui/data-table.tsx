'use client';

import { useMemo, useState } from 'react';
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
export type DataTableProps<Row extends { id: string }> = {
  label: string;
  rows: Row[];
  columns: Column<Row>[];
  /** The phone card for one row. */
  mobile: (row: Row) => ReactNode;
  search?: (row: Row) => string;
  filters?: Array<{ key: string; label: string; options: Option[]; value: (row: Row) => string }>;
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
export function DataTable<Row extends { id: string }>({ label, rows, columns, mobile, search, filters = [], rowMenu, rowLabel = (row) => row.id, onRowClick, selectedId, pageSize = 10, state = 'ready', onRetry, empty }: DataTableProps<Row>) {
  const t = useTranslations('table');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ColumnFiltersState>([]);
  const defs = useMemo<ColumnDef<Row>[]>(() => [
    ...columns.map((column): ColumnDef<Row> => ({ id: column.key, header: column.header, accessorFn: column.sort ?? (() => ''), cell: ({ row }) => column.render(row.original), enableSorting: Boolean(column.sort), sortDescFirst: false, enableColumnFilter: false, enableGlobalFilter: false })),
    ...filters.map((filter): ColumnDef<Row> => ({ id: `filter:${filter.key}`, accessorFn: filter.value, filterFn: 'equalsString', enableGlobalFilter: false })),
    { id: 'search', accessorFn: (row) => search?.(row) ?? '', enableColumnFilter: false },
  ], [columns, filters, search]);
  // eslint-disable-next-line react-hooks/incompatible-library -- the table object is only used in this component
  const table = useReactTable({
    data: rows, columns: defs, getRowId: (row) => row.id, state: { globalFilter: query, columnFilters: chosen }, initialState: { pagination: { pageSize } },
    onColumnFiltersChange: setChosen, globalFilterFn: 'includesString', getColumnCanGlobalFilter: (column) => column.id === 'search',
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(),
  });
  const total = table.getFilteredRowModel().rows.length;
  const visible = table.getRowModel().rows;
  const { pageIndex } = table.getState().pagination;
  const filtered = Boolean(query || chosen.length);
  const clear = () => { setQuery(''); setChosen([]); };
  const look = new Map(columns.map((column) => [column.key, cx(column.numeric && 'cq-num', column.hideMedium && 'cq-hide-md')]));
  const menu = (row: Row) => rowMenu && <DropdownMenu label={t('actionsFor', { name: rowLabel(row) })} items={rowMenu(row)} />;

  return (
    <div className="cq-ui cq-tablewrap">
      {(search || filters.length > 0) && <div className="cq-toolbar">
        {search && <Input className="cq-search" size="sm" icon={FiSearch} type="search" aria-label={t('searchIn', { name: label })} placeholder={t('search')} value={query} onChange={(event) => setQuery(event.target.value)} />}
        {filters.map((filter) => <Select key={filter.key} size="sm" aria-label={filter.label} value={(table.getColumn(`filter:${filter.key}`)?.getFilterValue() as string) ?? ''} onChange={(event) => table.getColumn(`filter:${filter.key}`)?.setFilterValue(event.target.value || undefined)} options={[{ value: '', label: filter.label }, ...filter.options]} />)}
        {filtered && <Button type="button" size="sm" variant="ghost" onClick={clear}>{t('clear')}</Button>}
      </div>}
      {state === 'loading' ? <SkeletonList rows={6} /> : state !== 'ready' ? <ErrorState kind={state} onRetry={onRetry} />
        : !total ? filtered && rows.length ? <EmptyState icon={FiSearch} title={t('noMatchTitle')} action={<Button type="button" variant="secondary" onClick={clear}>{t('clearFilters')}</Button>}>{t('noMatchText')}</EmptyState> : empty
        : <>
          <div className="cq-tablescroll"><table className="cq-table" aria-label={label}>
            <thead><tr>{table.getFlatHeaders().filter((header) => look.has(header.id)).map((header) => { const sorted = header.column.getIsSorted(); return <th key={header.id} className={look.get(header.id)} aria-sort={sorted ? (sorted === 'desc' ? 'descending' : 'ascending') : undefined}>{header.column.getCanSort() ? <button type="button" onClick={header.column.getToggleSortingHandler()}>{flexRender(header.column.columnDef.header, header.getContext())}<Icon as={sorted === 'desc' ? FiArrowDown : sorted ? FiArrowUp : FiChevronDown} small /></button> : flexRender(header.column.columnDef.header, header.getContext())}</th>; })}{rowMenu && <th><span className="cq-sr">{t('actions')}</span></th>}</tr></thead>
            <tbody>{visible.map((row) => <tr key={row.id} data-click={onRowClick ? '' : undefined} data-selected={row.id === selectedId || undefined} onClick={() => onRowClick?.(row.original)}>{row.getVisibleCells().filter((cell) => look.has(cell.column.id)).map((cell) => <td key={cell.id} className={look.get(cell.column.id)}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}{rowMenu && <td className="w-12">{menu(row.original)}</td>}</tr>)}</tbody>
          </table></div>
          <ul className="cq-cards" aria-label={label}>{visible.map((row) => <li key={row.id}><div className="cq-grow">{mobile(row.original)}</div>{menu(row.original)}</li>)}</ul>
          <div className="cq-tablefoot"><span aria-live="polite">{t('range', { from: pageIndex * pageSize + 1, to: pageIndex * pageSize + visible.length, total })}</span><div className="cq-row" data-nowrap><IconButton className="disabled:opacity-35" icon={FiChevronLeft} label={t('previous')} size="sm" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()} /><IconButton className="disabled:opacity-35" icon={FiChevronRight} label={t('next')} size="sm" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()} /></div></div>
        </>}
    </div>
  );
}
