"use client";

import { useState } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Command,
  Folder,
  Globe2,
  HardDrive,
  Moon,
  Search,
  Server,
  ShieldCheck,
  Sun,
  Wifi,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Kbd } from "@/components/ui/kbd";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAppConfig } from "@/components/app-config-provider";
import { useLocale } from "@/lib/preferences";
import { shouldShowSunIcon, useHydrated } from "@/lib/theme-hydration";

export default function DesignSystemPage() {
  const { locale, isRTL, toggleLocale, density, setDensity } = useLocale();
  const appConfig = useAppConfig();
  const ar = locale === "ar";
  const [showDetails, setShowDetails] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const themeMounted = useHydrated();
  const [notifications, setNotifications] = useState(true);

  const surfaces = [
    [ar ? "الخلفية" : "Background", "bg-background", "text-foreground"],
    [ar ? "البطاقة" : "Card", "bg-card", "text-card-foreground"],
    [ar ? "القائمة المنبثقة" : "Popover", "bg-popover", "text-popover-foreground"],
    [ar ? "الأساسي" : "Primary", "bg-primary", "text-primary-foreground"],
    [ar ? "الثانوي" : "Secondary", "bg-secondary", "text-secondary-foreground"],
    [ar ? "المكتوم" : "Muted", "bg-muted", "text-muted-foreground"],
    [ar ? "التمييز" : "Accent", "bg-accent", "text-accent-foreground"],
    [ar ? "التحذيري" : "Destructive", "bg-destructive", "text-white"],
  ] as const;

  const inventoryRows = [
    {
      name: "api-node-01",
      icon: Server,
      channel: "Agent",
      online: true,
      lastSeen: ar ? "الآن" : "Now",
    },
    {
      name: "worker-arm64",
      icon: HardDrive,
      channel: "Agent",
      online: true,
      lastSeen: ar ? "قبل 12 ث" : "12s ago",
    },
    {
      name: "staging-db",
      icon: Activity,
      channel: "Agent",
      online: false,
      lastSeen: "—",
    },
  ];

  return (
    <main
      lang={locale}
      dir={isRTL ? "rtl" : "ltr"}
      className="min-h-svh bg-background p-4 text-foreground sm:p-8"
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-8">
        <header className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{appConfig.name}</Badge>
              <Badge variant="outline">Cloud Modern</Badge>
              <Badge variant="outline">Tailwind v4</Badge>
              <Badge variant="outline">{ar ? "عربي RTL" : "English LTR"}</Badge>
            </div>
            <div className="space-y-1">
              <h1 className="text-3xl font-semibold tracking-tight">
                {ar ? "نظام الواجهة" : "Interface system"}
              </h1>
              <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                {ar
                  ? "مساحة عمل موحدة مبنية على مكوّنات Cloud Modern المتجاوبة مع العربية (RTL) والإنجليزية (LTR)، وحفظ التفضيلات محلياً ومزامنتها مع قاعدة البيانات."
                  : "A consistent operator workspace built with Cloud Modern primitives, bilingual RTL/LTR support, and local + database preference sync."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={toggleLocale}
            >
              <Globe2 className="size-4" />
              <span>{ar ? "English" : "العربية"}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={ar ? "تغيير المظهر" : "Toggle theme"}
              onClick={() =>
                setTheme(resolvedTheme === "dark" ? "light" : "dark")
              }
            >
              {shouldShowSunIcon(themeMounted, resolvedTheme) ? <Sun /> : <Moon />}
            </Button>
            <Button nativeButton={false} render={<Link href="/hosts" />}>
              <Command data-icon="inline-start" />
              {ar ? "فتح مساحة العمل" : "Open workspace"}
              {ar ? (
                <ArrowLeft data-icon="inline-end" />
              ) : (
                <ArrowUpRight data-icon="inline-end" />
              )}
            </Button>
          </div>
        </header>

        <section className="space-y-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              01 / {ar ? "الأسس" : "Foundations"}
            </p>
            <h2 className="text-xl font-semibold">
              {ar ? "الأسطح الدلالية" : "Semantic surfaces"}
            </h2>
            <p className="text-sm text-muted-foreground">
              {ar
                ? "تستهلك المكوّنات رموز الخلفية والمحتوى الدلالية المتوافقة مع المظهر الفاتح والداكن."
                : "Components consume semantic foreground and background tokens across light and dark modes."}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {surfaces.map(([name, surface, foreground]) => (
              <div
                key={name}
                className={
                  surface +
                  " " +
                  foreground +
                  " flex min-h-24 flex-col justify-between rounded-xl border border-border p-4"
                }
              >
                <span className="text-sm font-medium">{name}</span>
                <span className="font-mono text-xs opacity-75" dir="ltr">
                  {surface} / {foreground}
                </span>
                <span className="text-2xl font-semibold">Aa أ ب 09</span>
              </div>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <Card className="shadow-none">
              <CardHeader>
                <CardDescription>{ar ? "الخطوط" : "Typography"}</CardDescription>
                <CardTitle>Plus Jakarta Sans + IBM Plex Sans Arabic</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {ar
                  ? "وضوح عالٍ للنصوص العربية والإنجليزية مع JetBrains Mono للمسارات ومخرجات الطرفية."
                  : "Clean Latin and Arabic hierarchy paired with JetBrains Mono for paths and terminal logs."}
              </CardContent>
            </Card>
            <Card className="shadow-none">
              <CardHeader>
                <CardDescription>{ar ? "ارتفاع عناصر التحكم" : "Control height"}</CardDescription>
                <CardTitle>36 / 40 / 44 px</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {ar
                  ? "أهداف لمس مريحة على الجوال مع محاذاة دقيقة على الشاشات المكتبية."
                  : "Mobile-first touch targets with crisp desktop alignment and compact density option."}
              </CardContent>
            </Card>
            <Card className="shadow-none">
              <CardHeader>
                <CardDescription>{ar ? "التخزين والمزامنة" : "Preference sync"}</CardDescription>
                <CardTitle>localStorage + sessionStorage + SQLite</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {ar
                  ? "تُحفظ اللغة والمظهر والكثافة فوراً محلياً وتُزامن مع حسابك في قاعدة البيانات."
                  : "Locale, theme, and density persist locally and synchronize with your account in SQLite."}
              </CardContent>
            </Card>
          </div>
        </section>

        <Separator />

        <section className="space-y-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              02 / {ar ? "الإجراءات" : "Actions"}
            </p>
            <h2 className="text-xl font-semibold">
              {ar ? "الأزرار والقوائم والاختصارات" : "Buttons, menus and shortcuts"}
            </h2>
          </div>
          <Card className="shadow-none">
            <CardContent className="flex flex-wrap items-center gap-3 p-5">
              <Button>
                <Check data-icon="inline-start" />
                {ar ? "حفظ التغييرات" : "Save changes"}
              </Button>
              <Button variant="secondary">{ar ? "ثانوي" : "Secondary"}</Button>
              <Button variant="outline">{ar ? "محدد" : "Outline"}</Button>
              <Button variant="ghost">{ar ? "شفاف" : "Ghost"}</Button>
              <Button variant="destructive">{ar ? "إلغاء الوصول" : "Revoke access"}</Button>
              <ButtonGroup>
                <Button variant="outline" size="icon" aria-label={ar ? "بحث" : "Search"}>
                  <Search />
                </Button>
                <Button variant="outline" size="icon" aria-label={ar ? "المزيد" : "More"}>
                  <ChevronDown />
                </Button>
              </ButtonGroup>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="outline" />}>
                  {ar ? "إجراءات إضافية" : "More actions"} <ChevronDown data-icon="inline-end" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem>{ar ? "فتح الجهاز" : "Open device"}</DropdownMenuItem>
                  <DropdownMenuItem>{ar ? "نسخ العنوان" : "Copy address"}</DropdownMenuItem>
                  <DropdownMenuItem variant="destructive">
                    {ar ? "إزالة الجهاز" : "Remove device"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={ar ? "حالة الاتصال" : "Connection status"}
                    />
                  }
                >
                  <Wifi />
                </TooltipTrigger>
                <TooltipContent>
                  {ar ? "متصل بواجهة API" : "Connected to API"}
                </TooltipContent>
              </Tooltip>
              <div className="flex items-center gap-1" dir="ltr">
                <Kbd>⌘</Kbd>
                <Kbd>K</Kbd>
              </div>
              <Badge>{ar ? "افتراضي" : "Default"}</Badge>
              <Badge variant="secondary">{ar ? "متصل" : "Connected"}</Badge>
              <Badge variant="outline">{ar ? "قيد الانتظار" : "Pending"}</Badge>
              <Badge variant="destructive">{ar ? "فشل" : "Failed"}</Badge>
            </CardContent>
          </Card>
        </section>

        <Separator />

        <section className="space-y-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              03 / {ar ? "النماذج" : "Forms"}
            </p>
            <h2 className="text-xl font-semibold">
              {ar ? "حقول الإدخال" : "Field compositions"}
            </h2>
            <p className="text-sm text-muted-foreground">
              {ar
                ? "ترتبط التسميات والنصوص المساعدة بعناصر التحكم مباشرة في كلا الاتجاهين."
                : "Labels, helper text and validation stay attached to their controls in RTL and LTR."}
            </p>
          </div>
          <Card className="shadow-none">
            <CardContent className="grid gap-6 p-5 md:grid-cols-2">
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="ds-device">
                    {ar ? "اسم الجهاز" : "Device name"}
                  </FieldLabel>
                  <Input id="ds-device" placeholder="production-node-01" />
                  <FieldDescription>
                    {ar
                      ? "تسمية فريدة للجهاز البعيد."
                      : "A unique label for the remote device."}
                  </FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="ds-path">
                    {ar ? "مجلد العمل" : "Working directory"}
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <Folder />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="ds-path"
                      defaultValue="/home/operator/projects"
                      dir="ltr"
                      className="font-mono text-xs"
                    />
                  </InputGroup>
                </Field>
                <Field>
                  <FieldLabel htmlFor="ds-search">
                    {ar ? "البحث في الأجهزة" : "Search inventory"}
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <Search />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="ds-search"
                      placeholder={
                        ar ? "المضيف أو المستخدم أو الوسم" : "Hostname, user or tag"
                      }
                    />
                    <InputGroupAddon align="inline-end">
                      <Kbd>⌘K</Kbd>
                    </InputGroupAddon>
                  </InputGroup>
                </Field>
              </FieldGroup>
              <FieldGroup>
                <Field>
                  <FieldLabel>{ar ? "قناة الاتصال" : "Connection channel"}</FieldLabel>
                  <Select defaultValue="agent">
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="agent">
                        {ar ? "وكيل Connector Agent" : "Connector Agent"}
                      </SelectItem>
                      <SelectItem value="mcp">
                        {ar ? "بروتوكول MCP" : "MCP Interface"}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="ds-command">
                    {ar ? "معاينة الأمر" : "Command preview"}
                  </FieldLabel>
                  <Textarea
                    id="ds-command"
                    defaultValue="uptime && df -h"
                    dir="ltr"
                    className="min-h-20 font-mono text-xs"
                  />
                  <FieldDescription>
                    {ar
                      ? "تُنفّذ الأوامر على الجهاز المحدد فقط."
                      : "Commands are evaluated on the selected device."}
                  </FieldDescription>
                </Field>
                <Field orientation="horizontal">
                  <Checkbox
                    checked={notifications}
                    onCheckedChange={(checked) =>
                      setNotifications(checked === true)
                    }
                  />
                  <FieldContent>
                    <FieldLabel>
                      {ar ? "تفعيل الإشعارات" : "Enable notifications"}
                    </FieldLabel>
                    <FieldDescription>
                      {ar
                        ? "استقبال تحديثات حالة اتصال الأجهزة."
                        : "Receive device connection status updates."}
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>
        </section>

        <Separator />

        <section className="space-y-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              04 / {ar ? "عرض البيانات" : "Data display"}
            </p>
            <h2 className="text-xl font-semibold">
              {ar ? "الجداول والبطاقات المتجاوبة" : "Responsive tables and cards"}
            </h2>
          </div>
          <Card className="gap-0 py-0 shadow-none">
            <CardHeader className="flex-row items-center justify-between border-b px-5 py-4">
              <div>
                <CardTitle>{ar ? "الأجهزة" : "Devices"}</CardTitle>
                <CardDescription>
                  {ar
                    ? "تُعرض كبطاقات على الجوال وكجدول منظم على الشاشات الأكبر."
                    : "Stacked cards on mobile and structured table on desktop."}
                </CardDescription>
              </div>
              <Badge variant="secondary">
                {ar ? "3 أجهزة" : "3 devices"}
              </Badge>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-border md:hidden">
                {inventoryRows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <div key={row.name} className="space-y-2 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-medium">
                          <Icon className="size-4 text-muted-foreground" />
                          <span>{row.name}</span>
                        </div>
                        <Badge variant={row.online ? "secondary" : "outline"}>
                          {row.online ? (ar ? "متصل" : "Online") : ar ? "غير متصل" : "Offline"}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>{row.channel}</span>
                        <span className="font-mono tabular-nums">{row.lastSeen}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="ps-5">{ar ? "الجهاز" : "Device"}</TableHead>
                      <TableHead>{ar ? "القناة" : "Channel"}</TableHead>
                      <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
                      <TableHead className="pe-5 text-end">
                        {ar ? "آخر ظهور" : "Last seen"}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {inventoryRows.map((row) => {
                      const Icon = row.icon;
                      return (
                        <TableRow key={row.name}>
                          <TableCell className="ps-5">
                            <div className="flex items-center gap-2">
                              <Icon className="size-4 text-muted-foreground" />
                              {row.name}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">{row.channel}</Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant={row.online ? "secondary" : "outline"}>
                              {row.online && <Wifi className="me-1 size-3" />}
                              {row.online
                                ? ar
                                  ? "متصل"
                                  : "Online"
                                : ar
                                  ? "غير متصل"
                                  : "Offline"}
                            </Badge>
                          </TableCell>
                          <TableCell className="pe-5 text-end font-mono text-xs tabular-nums text-muted-foreground">
                            {row.lastSeen}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
          <Item variant="outline">
            <ItemMedia variant="icon">
              <ShieldCheck />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>
                {ar ? "بيانات اعتماد مشفّرة" : "Encrypted credentials"}
              </ItemTitle>
              <ItemDescription>
                {ar
                  ? "تُشفّر بيانات الاعتماد قبل الحفظ ولا تُعاد في استجابات القوائم."
                  : "Credentials are encrypted before storage and never returned by list APIs."}
              </ItemDescription>
            </ItemContent>
            <Badge variant="secondary">{ar ? "محمي" : "Protected"}</Badge>
          </Item>
        </section>

        <Separator />

        <section className="space-y-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              05 / {ar ? "الحالات والكثافة" : "States and density"}
            </p>
            <h2 className="text-xl font-semibold">
              {ar
                ? "التحميل والفراغ والأخطاء وكثافة الواجهة"
                : "Loading, empty, errors and interface density"}
            </h2>
          </div>
          <Tabs defaultValue="empty" className="gap-4">
            <TabsList>
              <TabsTrigger value="empty">{ar ? "فارغ" : "Empty"}</TabsTrigger>
              <TabsTrigger value="loading">{ar ? "تحميل" : "Loading"}</TabsTrigger>
              <TabsTrigger value="error">{ar ? "خطأ" : "Error"}</TabsTrigger>
            </TabsList>
            <TabsContent value="empty">
              <Card className="shadow-none">
                <CardContent className="p-4">
                  <Empty className="border border-dashed">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Folder />
                      </EmptyMedia>
                      <EmptyTitle>
                        {ar ? "لا توجد ملفات في هذا المجلد" : "No files in this directory"}
                      </EmptyTitle>
                      <EmptyDescription>
                        {ar
                          ? "ارفع ملفاً أو أنشئ مجلداً للبدء."
                          : "Upload a file or create a folder to get started."}
                      </EmptyDescription>
                    </EmptyHeader>
                    <Button variant="outline">
                      {ar ? "إنشاء مجلد" : "Create folder"}
                    </Button>
                  </Empty>
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="loading">
              <Card className="space-y-3 p-5 shadow-none">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner />
                  {ar ? "جارٍ تحميل الأجهزة…" : "Loading device inventory…"}
                </div>
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </Card>
            </TabsContent>
            <TabsContent value="error">
              <Alert variant="destructive">
                <ShieldCheck />
                <AlertTitle>
                  {ar ? "الوكيل لا يستجيب" : "Agent is not responding"}
                </AlertTitle>
                <AlertDescription>
                  {ar
                    ? "تأكد من أن الجهاز متصل وأن خدمة Agent تعمل."
                    : "Check that the device is online and the Agent process is running."}
                </AlertDescription>
              </Alert>
            </TabsContent>
          </Tabs>
          <Card className="shadow-none">
            <CardContent className="space-y-4 p-5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">
                  {ar ? "تقدم إعداد الوكيل" : "Agent setup progress"}
                </span>
                <Badge variant="secondary">75%</Badge>
              </div>
              <Progress value={75}>
                <ProgressLabel>
                  {ar ? "التسجيل والتحقق" : "Enrollment and verification"}
                </ProgressLabel>
                <ProgressValue />
              </Progress>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ToggleGroup
                  value={[density]}
                  onValueChange={(value) => {
                    const next = Array.isArray(value) ? value[0] : value;
                    if (next === "compact" || next === "comfortable") {
                      setDensity(next);
                    }
                  }}
                  variant="outline"
                  size="sm"
                >
                  <ToggleGroupItem value="compact">
                    {ar ? "مضغوط" : "Compact"}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="comfortable">
                    {ar ? "مريح" : "Comfortable"}
                  </ToggleGroupItem>
                </ToggleGroup>
                <Collapsible
                  open={showDetails}
                  onOpenChange={setShowDetails}
                  className="w-full rounded-lg border p-3 sm:w-auto"
                >
                  <CollapsibleTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-full justify-between"
                      />
                    }
                  >
                    {ar ? "تفاصيل متقدمة" : "Advanced details"}{" "}
                    <ChevronDown className="size-4" />
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-3 text-xs text-muted-foreground">
                    {ar
                      ? "تُدار المسافات والكثافة عبر متغيرات التصميم الموحدة وتُحفظ في تفضيلات الحساب."
                      : "Component spacing and density are controlled through semantic tokens and persisted to preferences."}
                  </CollapsibleContent>
                </Collapsible>
              </div>
            </CardContent>
          </Card>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-5 text-xs text-muted-foreground">
          <span>{appConfig.name} · Cloud Modern</span>
          <span>
            {ar ? "دعم عربي RTL وإنجليزي LTR" : "Arabic RTL & English LTR ready"}
          </span>
        </footer>
      </div>
    </main>
  );
}
