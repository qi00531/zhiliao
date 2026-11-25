# Windows 本机密钥辅助进程约定

`WindowsKeyHelperDecryptor` 通过 `WECHAT_KEY_HELPER` 调用一个经审查的本机 helper。该 helper 的职责是：

1. 只读扫描运行中的 `Weixin.exe` 进程内存，取得目标数据库的 SQLCipher 原始密钥；
2. 在 helper 进程内存中完成分页解密、WAL 帧校验与合并；
3. 只把解密后的临时副本写到调用方给出的私有目录。

## 安全边界

- 密钥只存在于 helper 进程内存，不写入 stdout、stderr、日志、仓库或数据库。
- 只处理调用方传入的数据库副本；不修改微信源文件、未读状态或聊天记录。
- 只使用目标数据库的 salt 与页 HMAC 校验候选密钥；未通过校验的候选立即丢弃。
- 解密副本由调用方在轮询结束后删除。

## 输入

PowerShell 命令形如：

```text
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass \
  -File <helper.ps1> -Jobs "<name>|<dbPath>|<outPath>;<name>|<dbPath>|<outPath>;..."
```

路径是 Windows 路径；DB 副本可带同名 `-wal` 文件。

## 输出

每行一个结果，禁止输出密钥或正文：

```text
RESULT|<name>|ok|<pages>|<walFrames>|<walCommitted>
RESULT|<name>|key_not_found|||
RESULT|<name>|<failure_reason>|||
STATS|<regions>|<bytes>|<literals>|<saltHits>|<binaryHits>|<bareHex>|<zero16>|<passwords>
```

后三个计数可以省略；调用方只使用前六个字段。

调用方只解析上述字段；任何非 `ok` 结果都会使本轮同步失败关闭，游标不推进。

## 当前状态

本仓库不内置内存扫描实现。未配置 helper 时，`npm run wechat:once` 会明确失败，不会尝试读取或入库消息。helper 必须在本机由用户授权后单独部署与审查。

微信 4.1+ 的已知可行路径是解析 `com.Tencent.WCDB.Config.Cipher` 配置对象（例如 WeChatMsg-4x `wx4/key.py` 的实现），而不是裸 32 字节 key 暴力扫描。该实现属于本机 helper，应由用户在其已验证的执行环境中运行；知了只消费 `RESULT` 元数据与私有临时目录中的解密副本。
