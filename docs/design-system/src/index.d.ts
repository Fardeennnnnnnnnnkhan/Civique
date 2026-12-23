import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, TextareaHTMLAttributes, SelectHTMLAttributes } from 'react';
type Option = string | { value: string; label: string; hint?: string };
type NavEntry = { id: string; label: string; icon: string | null; count?: number };
type MenuEntry = '-' | { icon?: string; label: string; onSelect?: () => void; disabled?: boolean; destructive?: boolean };
type Trigger = (props: object) => ReactNode;
/** Feather icon names, for example "user-check". */
type IconName = string;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'secondary' | 'ghost' | 'destructive'; size?: 'sm' | 'default' | 'lg'; isLoading?: boolean; icon?: IconName; iconEnd?: IconName; block?: boolean }
export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { icon: IconName; label: string; size?: 'sm' | 'default'; bordered?: boolean; dot?: boolean }
export interface DropdownMenuProps { label: string; items: MenuEntry[]; trigger: Trigger; align?: 'start' | 'end' }
export interface FormFieldProps { label: string; hint?: string; error?: string; optional?: boolean; children: ReactNode }
export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> { icon?: IconName }
export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {}
export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> { options: Option[]; size?: 'sm' }
export interface ComboboxProps { options: Option[]; value: string; onChange: (value: string) => void; placeholder?: string }
export interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> { label: string; hint?: string }
export interface SwitchProps extends InputHTMLAttributes<HTMLInputElement> { label: string; hint?: string }
export interface RadioGroupProps { label: string; value: string; onChange: (value: string) => void; options: Option[]; cards?: boolean }
export interface DatePickerProps { value: string; onChange: (isoDate: string) => void; min?: string }
export interface FileUploadProps { file: { name: string; size: string } | null; onChange: (file: { name: string; size: string } | null) => void; art?: ReactNode }
export interface DataTableProps<Row> { label: string; rows: Row[]; columns: { key: string; header: string; render?: (row: Row) => ReactNode; sort?: (row: Row) => string | number; numeric?: boolean; hideMedium?: boolean }[]; mobile: (row: Row) => ReactNode; search?: (row: Row) => string; filters?: { key: string; label: string; options: Option[] }[]; rowMenu?: (row: Row) => MenuEntry[]; onRowClick?: (row: Row) => void; selectedId?: string; pageSize?: number; state?: 'ready' | 'loading' | 'error' | 'denied'; onRetry?: () => void; empty?: ReactNode }
export interface CardProps { title?: ReactNode; description?: string; action?: ReactNode; flush?: boolean; children: ReactNode }
export interface StatCardProps { label: string; value: string; note?: string; tone?: 'danger' | 'warning' | 'success'; onClick?: () => void }
export interface TimelineProps { items: { title: string; detail?: string; time?: string; icon?: IconName; state?: 'current' | 'next' }[] }
export interface ChartCardProps { title: string; description?: string; unit: string; data: { label: string; value: number }[] }
export interface StatusBadgeProps { status: 'REPORTED' | 'AI_REVIEW' | 'OPEN' | 'ACKNOWLEDGED' | 'ASSIGNED' | 'IN_PROGRESS' | 'RESOLUTION_SUBMITTED' | 'AI_VERIFICATION' | 'CITIZEN_CONFIRMATION' | 'RESOLVED' | 'DUPLICATE' | 'REJECTED' | 'ESCALATED' | 'DISPUTED' | 'REOPENED' }
export interface PriorityBadgeProps { priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' }
/** `minutes` left; negative when overdue. */
export interface SlaClockProps { minutes?: number; paused?: boolean; met?: boolean }
export interface AlertProps { tone: 'neutral' | 'success' | 'warning' | 'danger'; title?: string; children: ReactNode; onDismiss?: () => void }
export interface ToastProps { message: string; action?: string }
export interface ProgressProps { label: string; value: number }
export interface DialogProps { open: boolean; title: string; description?: string; onClose: () => void; actions?: ReactNode; children?: ReactNode }
export interface ConfirmDialogProps { open: boolean; title: string; description: string; confirmLabel: string; destructive?: boolean; onClose: () => void; onConfirm: () => void }
export interface SheetProps { open: boolean; title: ReactNode; description?: ReactNode; side?: 'left' | 'right'; onClose: () => void; footer?: ReactNode; children: ReactNode }
export interface PopoverProps { label: string; trigger: Trigger; align?: 'start' | 'end'; width?: number; children: ReactNode }
export interface TooltipProps { text: string; children: ReactNode }
export interface CommandMenuProps { open: boolean; onClose: () => void; groups: { label: string; items: { label: string; hint?: string; icon?: IconName; onSelect?: () => void }[] }[] }
export interface SidebarProps { groups: { label: string; items: NavEntry[] }[]; current: string; onSelect: (id: string) => void; collapsed?: boolean; onToggle?: () => void }
export interface TopBarProps { language: 'en' | 'hi'; onLanguage: () => void; person: { name: string; initials: string }; notifications: { title: string; time: string; unread?: boolean }[]; onSearch?: () => void; onMenu?: () => void; start?: ReactNode }
export interface BreadcrumbProps { items: { label: string; onSelect?: () => void }[] }
export interface TabsProps { label: string; value: string; onChange: (id: string) => void; items: { id: string; label: string; count?: number }[] }
export interface StepperProps { steps: string[]; current: number }
export interface BottomBarProps { items: NavEntry[]; current: string; onSelect: (id: string) => void }
export interface SkeletonProps { width?: string; height?: number }
export interface EmptyStateProps { title: string; children: ReactNode; icon?: IconName; art?: boolean; action?: ReactNode }
export interface ErrorStateProps { kind?: 'error' | 'denied'; onRetry?: () => void }
export interface OfflineBannerProps { pending: number }
/** Page templates and the clickable prototype. */
export interface PrototypeProps { start?: { role?: 'official' | 'citizen' | 'worker'; page?: string; state?: string }; bar?: boolean }
