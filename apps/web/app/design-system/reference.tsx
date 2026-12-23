'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { FiArrowRight, FiCamera, FiCopy, FiEdit2, FiHome, FiInbox, FiSearch, FiSlash, FiTool, FiUser } from 'react-icons/fi';
import { Alert, Badge, BottomBar, Breadcrumb, Button, Card, ChartCard, Checkbox, Combobox, CommandMenu, ConfirmDialog, DataTable, DatePicker, Dialog, DropdownMenu, EmptyState, ErrorState, FileUpload, FormField, IconButton, INCIDENT_STATUSES, Input, OfflineBanner, PageHeader, Popover, PRIORITIES, PriorityBadge, Progress, RadioGroup, Select, Sheet, Sidebar, Skeleton, SlaClock, StatCard, StatusBadge, Stepper, Switch, Tabs, Textarea, Timeline, Tooltip, Wordmark, showToast } from '@/components/ui';

const COLOURS = ['background', 'foreground', 'primary', 'primary-hover', 'accent', 'muted', 'muted-foreground', 'border', 'input-hover', 'highlight', 'destructive', 'cf-success', 'cf-success-bg', 'cf-warning', 'cf-warning-bg', 'cf-info', 'cf-info-bg', 'cf-danger', 'cf-danger-bg'];
const PEOPLE = [{ value: 'a', label: 'Sample person A', hint: '2 jobs' }, { value: 'b', label: 'Sample person B', hint: '5 jobs' }];
const ROWS = Array.from({ length: 12 }, (_, index) => ({ id: `SAMPLE-${index + 1}`, title: `Sample problem ${index + 1}`, status: INCIDENT_STATUSES[index], priority: PRIORITIES[index % 4] }));
const NAV = [{ label: 'Home', href: '#home', icon: FiHome, active: true }, { label: 'Incidents', href: '#incidents', icon: FiInbox, active: false, count: 3 }, { label: 'Profile', href: '#profile', icon: FiUser, active: false }];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="cq-stack"><h2 className="cq-section">{title}</h2>{children}</section>;
}

export function DesignReference() {
  const [layer, setLayer] = useState<'dialog' | 'confirm' | 'sheet' | 'search' | null>(null);
  const [tab, setTab] = useState('one');
  const [person, setPerson] = useState('');
  const [day, setDay] = useState('');
  const [choice, setChoice] = useState('a');
  const [file, setFile] = useState<File | null>(null);
  const close = () => setLayer(null);
  return (
    <main className="cq-ui cq-content mx-auto w-full">
      <PageHeader title="Civique design reference" note="Every shared component, live. All content is sample data. Rules and page templates are in docs/design-system." />
      <Section title="Colours"><div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">{COLOURS.map((name) => <div key={name}><span className="block h-14 rounded-md border border-border" style={{ background: `var(--${name})` }} /><span className="cq-small">{name}</span></div>)}</div></Section>
      <Section title="Type"><Wordmark /><p className="cq-title">Page title</p><p className="cq-section">Section title</p><p className="cq-cardtitle">Card title</p><p>Body text</p><p className="cq-small cq-muted">Small supporting text</p><p lang="hi">हिन्दी में लिखा वाक्य</p></Section>
      <Section title="Actions">
        <div className="cq-row"><Button icon={FiCamera}>Primary</Button><Button variant="secondary">Secondary</Button><Button variant="ghost">Ghost</Button><Button variant="destructive">Destructive</Button><Button isLoading>Saving</Button><Button disabled>Disabled</Button></div>
        <div className="cq-row"><Button size="sm">Small</Button><Button>Default</Button><Button size="lg" iconEnd={FiArrowRight}>Large</Button><IconButton icon={FiSearch} label="Search" bordered />
          <Tooltip text="Names an icon"><IconButton icon={FiCopy} label="Copy" /></Tooltip>
          <DropdownMenu label="More actions" items={[{ icon: FiEdit2, label: 'Change category' }, '-', { icon: FiSlash, label: 'Reject this report', destructive: true }]} />
          <Popover label="Example" trigger={<Button variant="secondary">Popover</Button>}><p className="p-4">Short extra content.</p></Popover></div>
      </Section>
      <Section title="Layers"><div className="cq-row"><Button variant="secondary" onClick={() => setLayer('dialog')}>Dialog</Button><Button variant="secondary" onClick={() => setLayer('confirm')}>Confirm</Button><Button variant="secondary" onClick={() => setLayer('sheet')}>Sheet</Button><Button variant="secondary" onClick={() => setLayer('search')}>Search</Button><Button variant="secondary" onClick={() => showToast('Settings saved')}>Toast</Button></div></Section>
      <Section title="Forms"><div className="cq-pair">
        <Card className="cq-stack p-5"><FormField label="Name" hint="As on your ID"><Input placeholder="Your name" /></FormField><FormField label="Email" error="Enter an email like name@example.com."><Input defaultValue="name@" /></FormField><FormField label="Notes" optional><Textarea /></FormField><FormField label="Department"><Select options={PEOPLE} /></FormField></Card>
        <Card className="cq-stack p-5"><FormField label="Person"><Combobox options={PEOPLE} value={person} onChange={setPerson} placeholder="Search by name" /></FormField><FormField label="Date"><DatePicker value={day} onChange={setDay} /></FormField><Checkbox label="I agree" hint="What agreeing means" /><Switch label="Email me updates" defaultChecked /><RadioGroup cards label="Pick one" value={choice} onChange={setChoice} options={PEOPLE} /></Card>
      </div><FileUpload file={file} onChange={setFile} /></Section>
      <Section title="Status">
        <div className="cq-row">{INCIDENT_STATUSES.map((status) => <StatusBadge key={status} status={status} />)}</div>
        <div className="cq-row">{PRIORITIES.map((priority) => <PriorityBadge key={priority} priority={priority} />)}<Badge>Plain</Badge></div>
        <div className="cq-row gap-4"><SlaClock minutes={1900} /><SlaClock minutes={95} /><SlaClock minutes={-130} /><SlaClock paused /><SlaClock met /></div>
        <Alert tone="info" title="Information">Something to know.</Alert><Alert tone="neutral" title="AI suggestion">Advice only. An official decides.</Alert><Alert tone="warning">Check this before you continue.</Alert><Alert tone="danger" title="This did not save">Try again.</Alert>
        <Progress label="Uploading" value={64} /><OfflineBanner pending={2} />
      </Section>
      <Section title="Data">
        <div className="cq-stats"><StatCard label="Plain" value="12" note="A short note" /><StatCard label="Warning" value="3" note="Due soon" tone="warning" /><StatCard label="Danger" value="2" note="Overdue" tone="danger" /><StatCard label="Link" value="7" note="Opens a list" href="#data" /></div>
        <DataTable label="Sample problems" rows={ROWS} pageSize={5} columns={[{ key: 'title', header: 'Problem', sort: (row) => row.title, render: (row) => <span className="cq-strong">{row.title}</span> }, { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> }, { key: 'priority', header: 'Priority', render: (row) => <PriorityBadge priority={row.priority} /> }]} mobile={(row) => <div className="cq-stack" data-gap="2"><strong>{row.title}</strong><span><StatusBadge status={row.status} /></span></div>} search={(row) => row.title} filters={[{ key: 'priority', label: 'Any priority', options: PRIORITIES.map((value) => ({ value, label: value.toLowerCase() })), value: (row) => row.priority }]} rowMenu={() => [{ icon: FiCopy, label: 'Copy' }]} empty={<EmptyState title="Nothing here" />} />
        <div className="cq-two"><ChartCard title="Sample chart" unit="Count" labels={{ chart: 'Chart', table: 'Table', item: 'Type' }} data={[{ label: 'First', value: 14 }, { label: 'Second', value: 9 }, { label: 'Third', value: 3 }]} /><Card title="Timeline"><Timeline items={[{ title: 'Reported', time: '9:10 am' }, { title: 'Being repaired', state: 'current', icon: FiTool }, { title: 'Citizen decision', state: 'next' }]} /></Card></div>
      </Section>
      <Section title="States"><div className="cq-pair"><Card><EmptyState art title="First time or all clear">Says what will appear here.</EmptyState></Card><Card><EmptyState title="Nothing yet">Says what to do next.</EmptyState></Card><Card><ErrorState onRetry={() => undefined} /></Card><Card><ErrorState kind="denied" /></Card></div><Skeleton width="60%" /></Section>
      <Section title="Navigation"><Breadcrumb items={[{ label: 'Incidents', href: '#incidents' }, { label: 'SAMPLE-1' }]} /><Tabs label="Example" value={tab} onChange={setTab} items={[{ id: 'one', label: 'Overview' }, { id: 'two', label: 'Evidence', count: 2 }]} /><Stepper steps={['Photo', 'Location', 'Details', 'Review']} current={1} /><div className="cq-pair"><Card className="p-3"><Sidebar inSheet groups={[{ label: 'Work', items: NAV }]} /></Card><Card className="overflow-hidden"><BottomBar items={NAV} /></Card></div></Section>
      <Dialog open={layer === 'dialog'} title="A short decision" description="One question at a time." onClose={close} actions={<Button onClick={close}>Done</Button>} />
      <ConfirmDialog open={layer === 'confirm'} destructive title="Reject this report?" description="The citizen will be told. This stays in the history." confirmLabel="Reject report" onClose={close} onConfirm={close} />
      <Sheet open={layer === 'sheet'} title="One record" description="View or edit without leaving the list" onClose={close} footer={<Button onClick={close}>Save</Button>}><p>Content</p></Sheet>
      <CommandMenu open={layer === 'search'} onClose={close} groups={[{ label: 'Pages', items: NAV.map((item) => ({ id: item.href, label: item.label, icon: item.icon, onSelect: () => undefined })) }]} />
    </main>
  );
}
