import { useState } from 'react'
import { ChevronUp, ChevronDown, ChevronsUpDown, Inbox } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface Column<T> {
  key: keyof T | string
  header: string
  sortable?: boolean
  render?: (row: T) => React.ReactNode
}

interface DataTableProps<T> {
  data: T[]
  columns: Column<T>[]
  pageSize?: number
  className?: string
  emptyText?: string
}

export function DataTable<T extends Record<string, unknown>>({
  data,
  columns,
  pageSize = 10,
  className,
  emptyText = '無資料',
}: DataTableProps<T>) {
  const [page, setPage] = useState(1)
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc')
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
    setPage(1)
  }

  const sorted = sortKey
    ? [...data].sort((a, b) => {
        const av = a[sortKey]
        const bv = b[sortKey]
        const cmp = String(av ?? '').localeCompare(String(bv ?? ''))
        return sortDir === 'asc' ? cmp : -cmp
      })
    : data

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paginated = sorted.slice((safePage - 1) * pageSize, safePage * pageSize)

  const actionCols = columns.filter(
    (col) => col.header.trim() === '' || String(col.key) === 'actions'
  )
  const dataCols = columns.filter(
    (col) => col.header.trim() !== '' && String(col.key) !== 'actions'
  )
  const statusCol = dataCols.find((col) => String(col.key) === 'status')
  const primaryCol = dataCols[0]
  const detailCols = dataCols.filter((col) => col !== primaryCol && col !== statusCol)

  const renderCell = (col: Column<T>, row: T) =>
    col.render ? col.render(row) : String(row[String(col.key)] ?? '')

  return (
    <div className={cn('w-full', className)}>
      {/* Mobile card list (< md) */}
      <div className="md:hidden space-y-3">
        {paginated.length === 0 ? (
          <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex flex-col items-center justify-center gap-2 text-slate-400">
              <Inbox className="h-8 w-8 stroke-[1.5] text-slate-300" />
              <span className="text-sm">{emptyText}</span>
            </div>
          </div>
        ) : (
          paginated.map((row, i) => {
            const renderedActions = actionCols
              .map((col) => ({ key: String(col.key), node: renderCell(col, row) }))
              .filter((a) => a.node !== null && a.node !== undefined && a.node !== '')

            return (
              <div
                key={i}
                className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-2.5"
              >
                {/* Card header: primary column + optional status badge */}
                {primaryCol && (
                  <div className="flex items-start justify-between gap-3 pb-2 border-b border-slate-100">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-slate-400">{primaryCol.header}</div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5 break-words">
                        {renderCell(primaryCol, row)}
                      </div>
                    </div>
                    {statusCol && (
                      <div className="flex-shrink-0 pt-0.5">{renderCell(statusCol, row)}</div>
                    )}
                  </div>
                )}

                {/* Detail key-value rows */}
                {detailCols.length > 0 && (
                  <div className="space-y-1.5">
                    {detailCols.map((col) => (
                      <div key={String(col.key)} className="flex items-start justify-between gap-3 text-sm">
                        <span className="text-xs text-slate-400 flex-shrink-0 pt-0.5">{col.header}</span>
                        <span className="text-right text-slate-700 font-medium break-words min-w-0">
                          {renderCell(col, row)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Action buttons footer */}
                {renderedActions.length > 0 && (
                  <div className="pt-2.5 mt-1 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                    {renderedActions.map((a) => (
                      <div key={a.key}>{a.node}</div>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Desktop table (>= md) */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <table className="w-full text-sm">
          <thead className="bg-slate-50/90 border-b border-slate-200/80">
            <tr>
              {columns.map((col) => (
                <th
                  key={String(col.key)}
                  className={cn(
                    'px-4 py-3 text-left text-xs font-semibold text-slate-500 tracking-wide whitespace-nowrap',
                    col.sortable && 'cursor-pointer select-none hover:bg-slate-100/80 hover:text-slate-700 transition-colors'
                  )}
                  onClick={() => col.sortable && handleSort(String(col.key))}
                >
                  <div className="flex items-center gap-1">
                    {col.header}
                    {col.sortable && (
                      sortKey === String(col.key) ? (
                        sortDir === 'asc'
                          ? <ChevronUp className="h-3.5 w-3.5 text-indigo-600" />
                          : <ChevronDown className="h-3.5 w-3.5 text-indigo-600" />
                      ) : (
                        <ChevronsUpDown className="h-3.5 w-3.5 opacity-35" />
                      )
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {paginated.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-12 text-center">
                  <div className="flex flex-col items-center justify-center gap-2 text-slate-400">
                    <Inbox className="h-8 w-8 stroke-[1.5] text-slate-300" />
                    <span className="text-sm">{emptyText}</span>
                  </div>
                </td>
              </tr>
            ) : (
              paginated.map((row, i) => (
                <tr key={i} className="hover:bg-indigo-50/35 transition-colors">
                  {columns.map((col) => (
                    <td key={String(col.key)} className="px-4 py-3 text-slate-700">
                      {renderCell(col, row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between mt-3.5 gap-2.5 text-xs sm:text-sm text-slate-500">
          <span className="tabular-nums">
            共 <strong className="font-semibold text-slate-700">{sorted.length}</strong> 筆，第 {safePage} / {totalPages} 頁
          </span>
          <div className="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              size="sm"
              className="h-10 sm:h-9"
              disabled={safePage === 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一頁
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-10 sm:h-9"
              disabled={safePage === totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              下一頁
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
