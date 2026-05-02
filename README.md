# TypeScript tsserver Long Running Repo Demo

## 简介

这个 Demo 演示如何启动一个长驻 `tsserver` 进程，并针对一个 repo 里的 TypeScript 文件反复发送请求。

它展示三件事：

启动 `tsserver`。

打开 repo 内文件，让 `tsserver` 自动找到 `tsconfig.json`。

复用同一个进程请求 quick info、completion、diagnostics。

## 快速开始

### 环境要求

需要 Node.js 和 pnpm。

### 运行

```bash
pnpm install
pnpm demo
```

输出类似：

```text
## start one long-running tsserver

## quickinfo: greet
function greet(target: User): string

## completions: user.
age, name

## semantic diagnostics
16:24 - Type 'string' is not assignable to type 'number'.

## reuse same process
const user: User
```

## 概念讲解

### 第一部分：tsserver 怎么启动

`tsserver` 是 TypeScript 包里的一个 Node 脚本：

```ts
const tsserverPath = require.resolve('typescript/lib/tsserver.js', {
  paths: [cwd],
})

const child = spawn(process.execPath, [tsserverPath], {
  cwd,
  stdio: ['pipe', 'pipe', 'pipe'],
})
```

这里没有传 repo 参数。

`tsserver` 启动后只是一个进程。

真正让它知道 repo 的动作，是后面的 `open` 请求。

### 第二部分：打开 repo 里的文件

Demo repo 在：

```text
sample-repo/
  tsconfig.json
  src/index.ts
```

client 发这个请求：

```ts
await client.open(file)
```

底层协议消息是：

```ts
{
  seq: 1,
  type: 'request',
  command: 'open',
  arguments: {
    file: '/absolute/path/sample-repo/src/index.ts',
  },
}
```

`tsserver` 收到文件路径后，会向上找 `tsconfig.json`。

找到后，它会把这个文件放进对应 project。

这就是“针对 repo 工作”的关键。

不是：

```bash
tsserver --repo ./sample-repo
```

而是：

```text
启动 tsserver -> open repo 内文件 -> 自动加载 tsconfig project
```

### 第三部分：tsserver 协议格式

发给 `tsserver` 的请求是 JSON 行：

```ts
const payload = `${JSON.stringify(request)}\n`
child.stdin.write(payload)
```

`tsserver` 返回时使用 `Content-Length` framing：

```text
Content-Length: 118

{"seq":0,"type":"response",...}
```

所以 client 需要先读 header，再按长度读 JSON body。

Demo 里的解析逻辑：

```ts
const headerEnd = buffer.indexOf('\r\n\r\n')
const header = buffer.subarray(0, headerEnd).toString('utf8')
const lengthMatch = /Content-Length: (\d+)/i.exec(header)
const contentLength = Number(lengthMatch[1])
const messageStart = headerEnd + 4
const messageEnd = messageStart + contentLength
```

解析出消息后，再按 `request_seq` 找到对应请求。

### 第四部分：quick info

请求：

```ts
const quickInfo = await client.quickInfo(file, line, offset)
```

底层命令：

```ts
{
  command: 'quickinfo',
  arguments: {
    file,
    line,
    offset,
  },
}
```

它等价于编辑器 hover。

Demo 对 `greet` 请求 quick info：

```text
function greet(target: User): string
```

### 第五部分：completion

请求：

```ts
const completions = await client.completions(file, line, offset)
```

底层命令：

```ts
{
  command: 'completions',
  arguments: {
    file,
    line,
    offset,
  },
}
```

Demo 文件里有：

```ts
user.
```

`user` 的类型是：

```ts
export type User = {
  name: string
  age: number
}
```

所以补全结果里有：

```text
age, name
```

### 第六部分：diagnostics

请求：

```ts
const diagnostics = await client.semanticDiagnostics(file)
```

底层命令：

```ts
{
  command: 'semanticDiagnosticsSync',
  arguments: {
    file,
  },
}
```

Demo 里故意写了一个类型错误：

```ts
greet({ name: 'Grace', age: 'unknown' })
```

`age` 应该是 `number`，这里传了 `string`。

所以输出：

```text
Type 'string' is not assignable to type 'number'.
```

### 第七部分：复用同一个进程

Demo 没有每次请求都重新启动 `tsserver`。

它只创建一次：

```ts
const client = new TsServerClient(process.cwd())
```

然后连续请求：

```ts
await client.open(file)
await client.quickInfo(file, line, offset)
await client.completions(file, line, offset)
await client.semanticDiagnostics(file)
await client.quickInfo(file, anotherLine, anotherOffset)
```

同一个 `tsserver` 会复用已经加载的 project、AST、类型信息。

真实编辑器也是这种模式。

## 完整示例

核心 client 在 `src/tsserver-client.ts`。

启动进程：

```ts
this.child = spawn(process.execPath, [tsserverPath], {
  cwd,
  stdio: ['pipe', 'pipe', 'pipe'],
})
```

发送请求：

```ts
const request = {
  seq: ++this.seq,
  type: 'request',
  command,
  arguments: args,
}

this.child.stdin.write(`${JSON.stringify(request)}\n`)
```

读取响应：

```ts
this.child.stdout.on('data', (chunk) => {
  this.buffer = Buffer.concat([this.buffer, chunk])
  this.readMessages()
})
```

按 `request_seq` 匹配响应：

```ts
const pendingRequest = this.pendingRequests.get(message.request_seq)
pendingRequest.resolve(message)
```

demo 逻辑在 `src/main.ts`。

它只做演示：

```ts
await client.open(file)
await client.quickInfo(file, line, offset)
await client.completions(file, line, offset)
await client.semanticDiagnostics(file)
```

## 注意事项

`line` 和 `offset` 都是 1-based。

`offset` 是列号，不是字符串下标。

`open` 传绝对路径最稳。

长期运行时，要处理退出、重启、内存增长、文件变更。

如果文件内容来自内存编辑器，还需要发送 `change` 请求。

## 中文完整讲解

`tsserver` 可以理解成“TypeScript 编辑器后端”。

它不是一个普通 CLI。

你不是每次运行一条命令拿一次结果。

你启动它一次，然后一直通过 stdin/stdout 跟它说话。

repo 不是通过启动参数传进去的。

repo 是通过文件路径被发现的。

流程是：

```text
启动 tsserver
打开 /repo/src/index.ts
tsserver 往上找 /repo/tsconfig.json
创建 project
后续请求都复用这个 project
```

第一次 `open` 通常比较慢，因为要读 `tsconfig`、扫描文件、建类型信息。

后面的 `quickinfo`、`completions`、`diagnostics` 会更快，因为进程没退出，缓存还在。

这就是编辑器补全不卡的原因之一。

如果你要做 AI coding agent、在线编辑器、代码检索工具，可以把 `tsserver` 当成一个长期服务。

常见结构是：

```text
一个 repo 一个 tsserver
或多个 repo 共享一个 tsserver
请求进来 -> 找文件 -> 发给 tsserver -> 返回结果
```

更简单的工具可以直接用 `createLanguageService`。

更接近编辑器行为、想复用 TypeScript 官方 server 行为时，用 `tsserver` 更合适。
