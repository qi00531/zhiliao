const { app, dialog, Menu, safeStorage, shell } = require('electron')
const { readFileSync, renameSync, writeFileSync } = require('node:fs')
const { join, isAbsolute } = require('node:path')
const { parseEnv } = require('node:util')

const keys = ['AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL', 'COLLECTION_INGEST_KEY',
  'WECHAT_AUTHORIZED_GROUP', 'WECHAT_PLAIN_DB', 'WECHAT_PLAIN_CONTACT_DB', 'WECHAT_PLAIN_BIZ_DB']
function validate(input) {
  const settings = Object.fromEntries(keys.filter(k => input[k]).map(k => [k, input[k]]))
  if (!Object.keys(settings).length) throw Error('没有识别到知了配置')
  if (settings.COLLECTION_INGEST_KEY && settings.COLLECTION_INGEST_KEY.length < 16) throw Error('收藏连接密钥过短')
  const ai = [settings.AI_MODEL, settings.AI_BASE_URL, settings.AI_API_KEY]
  if (ai.some(Boolean) && (!ai.every(Boolean) || !/^https?:\/\//.test(settings.AI_BASE_URL) || !URL.canParse(settings.AI_BASE_URL))) {
    throw Error('请检查模型、地址和 API 密钥是否完整')
  }
  for (const key of keys.filter(k => k.endsWith('_DB'))) {
    if (settings[key] && !isAbsolute(settings[key])) throw Error('快照需要绝对路径')
  }
  if (settings.WECHAT_PLAIN_DB && !settings.WECHAT_AUTHORIZED_GROUP) throw Error('请指定已授权群')
  if (settings.WECHAT_PLAIN_BIZ_DB && !settings.WECHAT_PLAIN_CONTACT_DB) throw Error('公众号需要联系人快照')
  return { ...settings, enableAI: Boolean(input.enableAI && settings.AI_MODEL) }
}
function file() { return join(app.getPath('userData'), 'sources.bin') }
function save(input) {
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw Error('系统密钥存储不可用，未保存配置')
  }
  const data = safeStorage.encryptString(JSON.stringify(validate(input)))
  writeFileSync(file() + '.tmp', data, { mode: 0o600 })
  renameSync(file() + '.tmp', file())
}
function load() {
  try { return validate(JSON.parse(safeStorage.decryptString(readFileSync(file())))) }
  catch (error) {
    if (error.code !== 'ENOENT') dialog.showErrorBox('配置无法读取', '已保留原文件。请在信源菜单重新导入配置。')
    return {}
  }
}
function installMenu(settings, backend) {
  const labels = { idle: '暂无新增', ingested: '已导入', failed: '读取失败', baselined: '已建立基线', awaiting_selection: '待选择公众号' }
  function change(action) {
    try {
      const next = action()
      if (!next) return
      save(next)
      dialog.showMessageBoxSync({ message: '配置已保存，退出并重新打开知了后生效。' })
    } catch (error) {
      dialog.showErrorBox('未保存', error.message)
    }
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '信源', submenu: [
      { label: '查看连接状态', accelerator: 'CmdOrCtrl+,', click() {
        const state = backend.snapshots.states
        const describe = (key, enabled) => labels[state[key]] || (enabled ? '读取中' : '未配置')
        dialog.showMessageBoxSync({ message: '本机信源', detail: [
          'AI · ' + (settings.enableAI ? settings.AI_MODEL + '（已配置）' : settings.AI_MODEL ? '待启用' : '未配置'),
          '收藏与关注 · ' + (backend.address ? '监听 127.0.0.1:8787' : settings.COLLECTION_INGEST_KEY ? '端口被占用' : '未配置'),
          '微信群快照 · ' + describe('group', settings.WECHAT_PLAIN_DB),
          '公众号快照 · ' + describe('official', settings.WECHAT_PLAIN_BIZ_DB),
          '仅在明文快照文件更新后读取新内容。',
        ].join('\n') })
      } },
      { label: '导入配置文件…', click: () => change(() => {
        const files = dialog.showOpenDialogSync({ properties: ['openFile', 'showHiddenFiles'] })
        if (!files) return
        const next = validate(parseEnv(readFileSync(files[0], 'utf8')))
        if (dialog.showMessageBoxSync({ message: '用所选文件替换本机信源配置？',
          detail: '仅导入 AI、收藏密钥和微信快照设置。AI 默认关闭，已有资料不会删除。',
          buttons: ['取消', '导入'], defaultId: 0 }) === 1) return next
      }) },
      { label: settings.enableAI ? '停用 AI' : '启用 AI…', enabled: Boolean(settings.AI_MODEL), click: () => change(() => {
        const next = load()
        if (!next.enableAI && dialog.showMessageBoxSync({ message: '启用自动分析？',
          detail: '历史待处理内容及新内容将发送到 ' + new URL(next.AI_BASE_URL).origin + '，可能产生费用。',
          buttons: ['取消', '启用'], defaultId: 0 }) !== 1) return
        return { ...next, enableAI: !next.enableAI }
      }) },
      { label: '打开资料目录', click: () => shell.openPath(app.getPath('userData')) },
      { role: 'quit', label: '退出' },
    ] },
    { role: 'editMenu', label: '编辑' }, { role: 'viewMenu', label: '视图' },
  ]))
}
module.exports = { load, save, installMenu }
