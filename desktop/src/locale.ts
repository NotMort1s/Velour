export const languages = [
  ["zh-Hans", "简体中文"], ["zh", "繁體中文"], ["en", "English"], ["ja", "日本語"], ["th", "ไทย"],
] as const;
export type Language = typeof languages[number][0];

export function languageOf(value: unknown): Language {
  return languages.find(([code]) => code === value)?.[0] ?? "zh-Hans";
}

const locales: Record<Language, string> = {
  "zh-Hans": "zh-CN", zh: "zh-TW", en: "en-US", ja: "ja-JP", th: "th-TH",
};
const taskTimeFormats = new Map<Language, Intl.DateTimeFormat>();
export function formatTaskTime(seconds: number, language: Language) {
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return "—";
  let format = taskTimeFormats.get(language);
  if (!format) {
    format = new Intl.DateTimeFormat(locales[language], {
      dateStyle: "short", timeStyle: "short", calendar: "gregory",
    });
    taskTimeFormats.set(language, format);
  }
  return format.format(date);
}

// The source text doubles as the fallback for surfaces still being translated.
// Columns are Traditional Chinese, English, Japanese, and Thai.
export type LocaleCatalog = Record<string, readonly [string, string, string, string]>;
const labels: LocaleCatalog = {
  "手动代理": ["手動代理", "Manual proxy", "手動プロキシ", "พร็อกซีที่กำหนดเอง"],
  "直连": ["直接連線", "Direct", "直接接続", "เชื่อมต่อโดยตรง"],
  "站点": ["網站", "Site", "サイト", "เว็บไซต์"],
  "{n} 项新作品待确认": ["{n} 項新作品待確認", "{n} new works await confirmation", "確認待ちの新着作品 {n} 件", "มีผลงานใหม่รอยืนยัน {n} รายการ"],
  "请求超时": ["請求逾時", "Request timed out", "リクエストがタイムアウトしました", "คำขอหมดเวลา"],
  "站点要求浏览器验证": ["網站要求瀏覽器驗證", "The site requires browser verification", "サイトがブラウザー認証を要求しています", "เว็บไซต์ต้องการการยืนยันผ่านเบราว์เซอร์"],
  "下载队列已满": ["下載佇列已滿", "Download queue is full", "ダウンロードキューがいっぱいです", "คิวดาวน์โหลดเต็ม"],
  "创作者待确认": ["創作者待確認", "Creator unconfirmed", "作者の確認待ち", "ยังไม่ได้ยืนยันผู้สร้าง"],
  "选择 {title}": ["選取 {title}", "Select {title}", "{title} を選択", "เลือก {title}"],
  "第 {page} 页": ["第 {page} 頁", "Page {page}", "{page} ページ", "หน้า {page}"],
  "工作区": ["工作區", "Workspace", "ワークスペース", "พื้นที่ทำงาน"],
  "SpaceUI 预览": ["SpaceUI 預覽", "SpaceUI Preview", "SpaceUI プレビュー", "SpaceUI รุ่นตัวอย่าง"],
  "发现": ["探索", "Discover", "探す", "ค้นหา"],
  "下载": ["下載", "Downloads", "ダウンロード", "ดาวน์โหลด"],
  "追踪": ["追蹤", "Tracking", "フォロー", "ติดตาม"],
  "设置": ["設定", "Settings", "設定", "การตั้งค่า"],
  "下载服务已连接": ["下載服務已連線", "Download service connected", "ダウンロードサービスに接続済み", "เชื่อมต่อบริการดาวน์โหลดแล้ว"],
  "下载服务未连接": ["下載服務未連線", "Download service disconnected", "ダウンロードサービスに未接続", "ยังไม่ได้เชื่อมต่อบริการดาวน์โหลด"],
  "待处理": ["待處理", "Pending", "保留中", "รอดำเนินการ"],
  "下载历史": ["下載歷史", "History", "ダウンロード履歴", "ประวัติการดาวน์โหลด"],
  "全部": ["全部", "All", "すべて", "ทั้งหมด"],
  "添加链接": ["新增連結", "Add links", "リンクを追加", "เพิ่มลิงก์"],
  "作品链接": ["作品連結", "Video links", "動画のリンク", "ลิงก์วิดีโอ"],
  "粘贴作品链接，每行一条": ["貼上作品連結，每行一筆", "Paste video links, one per line", "動画のリンクを1行ずつ貼り付け", "วางลิงก์วิดีโอหนึ่งรายการต่อบรรทัด"],
  "存入待下载": ["存入待下載", "Save for later", "後でダウンロード", "บันทึกไว้ดาวน์โหลดภายหลัง"],
  "开始下载": ["開始下載", "Start download", "ダウンロード開始", "เริ่มดาวน์โหลด"],
  "关闭": ["關閉", "Close", "閉じる", "ปิด"],
  "搜索任务": ["搜尋任務", "Search tasks", "タスクを検索", "ค้นหางาน"],
  "任务分组": ["任務群組", "Task groups", "タスクのグループ", "กลุ่มงาน"],
  "仅订阅下载": ["僅訂閱下載", "Subscription only", "購読のみ", "เฉพาะงานจากการติดตาม"],
  "订阅下载": ["訂閱下載", "Subscription", "購読から", "จากการติดตาม"],
  "恢复队列调度": ["恢復佇列調度", "Resume queue", "キューの実行を再開", "เริ่มคิวต่อ"],
  "暂停整个队列": ["暫停整個佇列", "Pause entire queue", "キュー全体を一時停止", "พักคิวทั้งหมด"],
  "任务": ["任務", "Task", "タスク", "งาน"],
  "状态": ["狀態", "Status", "状態", "สถานะ"],
  "进度": ["進度", "Progress", "進捗", "ความคืบหน้า"],
  "来源": ["來源", "Source", "ソース", "แหล่งที่มา"],
  "操作": ["操作", "Actions", "操作", "การดำเนินการ"],
  "最近更新": ["最近更新", "Last updated", "最終更新", "อัปเดตล่าสุด"],
  "开始": ["開始", "Start", "開始", "เริ่ม"],
  "暂停": ["暫停", "Pause", "一時停止", "พัก"],
  "继续": ["繼續", "Resume", "再開", "ทำต่อ"],
  "重试": ["重試", "Retry", "再試行", "ลองใหม่"],
  "待下载": ["待下載", "Ready to download", "未ダウンロード", "พร้อมดาวน์โหลด"],
  "准备中": ["準備中", "Preparing", "準備中", "กำลังเตรียม"],
  "下载中": ["下載中", "Downloading", "ダウンロード中", "กำลังดาวน์โหลด"],
  "已暂停": ["已暫停", "Paused", "一時停止中", "พักอยู่"],
  "已下载": ["已下載", "Downloaded", "ダウンロード済み", "ดาวน์โหลดแล้ว"],
  "已取消": ["已取消", "Canceled", "キャンセル済み", "ยกเลิกแล้ว"],
  "未完成": ["未完成", "Incomplete", "未完了", "ยังไม่เสร็จ"],
  "字幕失败": ["字幕失敗", "Subtitles failed", "字幕の処理に失敗", "สร้างคำบรรยายไม่สำเร็จ"],
  "暂停中": ["暫停中", "Pausing", "一時停止処理中", "กำลังพัก"],
  "等待中": ["等待中", "Waiting", "待機中", "กำลังรอ"],
  "等待重试": ["等待重試", "Waiting to retry", "再試行待ち", "รอลองใหม่"],
  "已排程": ["已排程", "Scheduled", "予約済み", "ตั้งเวลาแล้ว"],
  "重新排队中": ["重新排隊中", "Requeuing", "キューに戻しています", "กำลังเข้าคิวใหม่"],
  "未检测到日语语音": ["未偵測到日語語音", "No Japanese speech detected", "日本語音声が見つかりません", "ไม่พบเสียงพูดภาษาญี่ปุ่น"],
  "取消中": ["取消中", "Canceling", "キャンセル中", "กำลังยกเลิก"],
  "停止中": ["停止中", "Stopping", "停止処理中", "กำลังหยุด"],
  "访问受限或解析失败": ["存取受限或解析失敗", "Access blocked or parsing failed", "アクセス制限または解析失敗", "การเข้าถึงถูกจำกัดหรือแยกข้อมูลไม่ได้"],
  "字幕准备中": ["字幕準備中", "Preparing subtitles", "字幕の準備中", "กำลังเตรียมคำบรรยาย"],
  "字幕识别中": ["字幕辨識中", "Recognizing speech", "音声を認識中", "กำลังถอดเสียง"],
  "字幕翻译中": ["字幕翻譯中", "Translating subtitles", "字幕を翻訳中", "กำลังแปลคำบรรยาย"],
  "成功": ["成功", "Succeeded", "成功", "สำเร็จ"],
  "失败": ["失敗", "Failed", "失敗", "ไม่สำเร็จ"],
  "未启用": ["未啟用", "Not enabled", "無効", "ไม่ได้เปิดใช้"],
  "已中断": ["已中斷", "Interrupted", "中断済み", "ถูกขัดจังหวะ"],
  "等待处理": ["等待處理", "Pending", "処理待ち", "รอดำเนินการ"],
  "已有字幕": ["已有字幕", "Subtitles present", "字幕あり", "มีคำบรรยายแล้ว"],
  "无可识别语音": ["無可辨識語音", "No recognizable speech", "認識可能な音声なし", "ไม่มีเสียงพูดที่รู้จำได้"],
  "正在连接下载服务": ["正在連線下載服務", "Connecting to download service", "ダウンロードサービスに接続中", "กำลังเชื่อมต่อบริการดาวน์โหลด"],
  "下载服务未就绪": ["下載服務未就緒", "Download service is not ready", "ダウンロードサービスの準備ができていません", "บริการดาวน์โหลดยังไม่พร้อม"],
  "正在保存下载队列…": ["正在儲存下載佇列…", "Saving download queue…", "ダウンロードキューを保存中…", "กำลังบันทึกคิวดาวน์โหลด…"],
  "重新连接": ["重新連線", "Reconnect", "再接続", "เชื่อมต่อใหม่"],
  "继续处理字幕": ["繼續處理字幕", "Continue subtitles", "字幕処理を再開", "ทำคำบรรยายต่อ"],
  "移除记录": ["移除記錄", "Remove record", "記録を削除", "นำระเบียนออก"],
  "取消任务": ["取消任務", "Cancel task", "タスクをキャンセル", "ยกเลิกงาน"],
  "任务详情": ["任務詳情", "Task details", "タスクの詳細", "รายละเอียดงาน"],
  "保存位置": ["儲存位置", "Save location", "保存先", "ตำแหน่งบันทึก"],
  "视频": ["影片", "Video", "動画", "วิดีโอ"],
  "打开视频": ["開啟影片", "Open video", "動画を開く", "เปิดวิดีโอ"],
  "打开保存目录": ["開啟儲存資料夾", "Open save folder", "保存先を開く", "เปิดโฟลเดอร์บันทึก"],
  "关闭详情": ["關閉詳情", "Close details", "詳細を閉じる", "ปิดรายละเอียด"],
  "清除选择": ["清除選取", "Clear selection", "選択を解除", "ล้างการเลือก"],
  "没有匹配的任务": ["沒有符合的任務", "No matching tasks", "一致するタスクはありません", "ไม่พบงานที่ตรงกัน"],
  "暂无下载历史": ["暫無下載歷史", "No download history", "ダウンロード履歴がありません", "ยังไม่มีประวัติการดาวน์โหลด"],
  "没有待处理的任务": ["沒有待處理的任務", "No pending tasks", "保留中のタスクはありません", "ไม่มีงานที่รอดำเนินการ"],
  "下载队列为空": ["下載佇列為空", "Download queue is empty", "ダウンロードキューが空です", "คิวดาวน์โหลดว่าง"],
  "添加第一个任务": ["新增第一筆任務", "Add your first task", "最初のタスクを追加", "เพิ่มงานแรก"],
  "设置分组": ["設定群組", "Settings groups", "設定のカテゴリ", "หมวดหมู่การตั้งค่า"],
  "外观": ["外觀", "Appearance", "外観", "รูปลักษณ์"],
  "连接": ["連線", "Connection", "接続", "การเชื่อมต่อ"],
  "字幕": ["字幕", "Subtitles", "字幕", "คำบรรยาย"],
  "通知": ["通知", "Notifications", "通知", "การแจ้งเตือน"],
  "更新": ["更新", "Updates", "更新", "อัปเดต"],
  "数据迁移": ["資料移轉", "Data migration", "データ移行", "ย้ายข้อมูล"],
  "界面语言": ["介面語言", "Interface language", "表示言語", "ภาษาของหน้าจอ"],
  "主题": ["佈景主題", "Theme", "テーマ", "ธีม"],
  "深色": ["深色", "Dark", "ダーク", "มืด"],
  "浅色": ["淺色", "Light", "ライト", "สว่าง"],
  "跟随系统": ["跟隨系統", "Use system setting", "システム設定に従う", "ใช้การตั้งค่าของระบบ"],
  "预览数据目录": ["預覽資料目錄", "Preview data folder", "プレビューデータのフォルダー", "โฟลเดอร์ข้อมูลรุ่นตัวอย่าง"],
  "还原本组修改": ["還原本組變更", "Discard changes", "変更を破棄", "ยกเลิกการเปลี่ยนแปลง"],
  "保存本组设置": ["儲存本組設定", "Save settings", "設定を保存", "บันทึกการตั้งค่า"],
  "设置已保存。": ["設定已儲存。", "Settings saved.", "設定を保存しました。", "บันทึกการตั้งค่าแล้ว"],
  "{n} 条任务": ["{n} 筆任務", "Tasks ({n})", "タスク {n} 件", "{n} งาน"],
  "已选 {n} 项": ["已選取 {n} 項", "{n} selected", "{n} 件選択中", "เลือก {n} รายการ"],
  "已添加 {n} 条任务。": ["已新增 {n} 筆任務。", "Added {n} tasks.", "{n} 件のタスクを追加しました。", "เพิ่ม {n} งานแล้ว"],
};

export function translator(language: Language, surface?: LocaleCatalog) {
  const index = languages.findIndex(([code]) => code === language) - 1;
  return (source: string, values: Record<string, string | number> = {}) =>
    (surface?.[source]?.[index] ?? labels[source]?.[index] ?? source)
      .replace(/\{(\w+)\}/g, (token, name: string) => Object.hasOwn(values, name) ? String(values[name]) : token);
}
