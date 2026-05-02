import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process' // 导入子进程 API 和子进程类型
import { once } from 'node:events' // 导入一次性事件等待工具
import path from 'node:path' // 导入路径拼接工具

export type TssRequest = { // 定义发给 tsserver 的请求结构
  seq: number // 请求序号
  type: 'request' // 消息类型固定为 request
  command: string // tsserver 命令名
  arguments?: unknown // 命令参数
} // 结束请求类型

export type TssResponse<T = unknown> = { // 定义 tsserver 响应结构
  seq: number // 响应自身序号
  type: 'response' // 消息类型固定为 response
  command: string // 响应对应的命令名
  request_seq: number // 对应的请求序号
  success: boolean // 命令是否成功
  message?: string // 失败时的错误消息
  body?: T // 成功时的响应体
} // 结束响应类型

export type TssEvent<T = unknown> = { // 定义 tsserver 事件结构
  seq: number // 事件序号
  type: 'event' // 消息类型固定为 event
  event: string // 事件名
  body?: T // 事件内容
} // 结束事件类型

type PendingRequest = { // 定义等待中的请求
  resolve: (response: TssResponse) => void // 成功响应回调
  reject: (error: Error) => void // 失败响应回调
} // 结束等待请求类型

export type Diagnostic = { // 定义语义诊断结构
  start: { // 诊断起始位置
    line: number // 1-based 行号
    offset: number // 1-based 列号
  } // 结束起始位置
  text: string // 诊断文本
  category: string // 诊断类别
} // 结束诊断类型

export type CompletionEntry = { // 定义补全项结构
  name: string // 补全名
  kind: string // 补全类型
} // 结束补全项类型

export type QuickInfo = { // 定义 quick info 结构
  displayString: string // 可展示的类型文本
} // 结束 quick info 类型

export class TsServerClient { // 封装一个长驻 tsserver 客户端
  private readonly child: ChildProcessWithoutNullStreams // 保存 tsserver 子进程
  private readonly pendingRequests = new Map<number, PendingRequest>() // 保存未完成请求
  private buffer = Buffer.alloc(0) // 保存尚未解析完的 stdout 数据
  private seq = 0 // 请求序号计数器

  constructor(private readonly cwd: string) { // 创建客户端并启动 tsserver
    const tsserverPath = require.resolve('typescript/lib/tsserver.js', { // 定位当前项目安装的 tsserver
      paths: [cwd], // 从指定工作目录查找 typescript 包
    }) // 结束 tsserver 路径解析

    this.child = spawn(process.execPath, [tsserverPath], { // 启动 node tsserver.js
      cwd, // 设置进程工作目录
      stdio: ['pipe', 'pipe', 'pipe'], // 使用 stdin/stdout/stderr 通信
    }) // 结束子进程启动

    this.child.stdout.on('data', (chunk: Buffer) => { // 监听 tsserver stdout
      this.buffer = Buffer.concat([this.buffer, chunk]) // 把新数据追加到缓冲区
      this.readMessages() // 尝试解析完整消息
    }) // 结束 stdout 监听

    this.child.stderr.on('data', (chunk: Buffer) => { // 监听 tsserver stderr
      process.stderr.write(chunk) // 原样转发错误输出
    }) // 结束 stderr 监听

    this.child.on('exit', (code) => { // 监听 tsserver 退出
      const error = new Error(`tsserver exited with code ${code}`) // 构造退出错误

      this.pendingRequests.forEach((request) => request.reject(error)) // 拒绝所有未完成请求
      this.pendingRequests.clear() // 清空等待队列
    }) // 结束退出监听
  } // 结束构造函数

  async open(file: string): Promise<void> { // 打开文件并触发 project 加载
    await this.request('open', { // 发送 open 命令
      file, // 传入绝对文件路径
    }) // 等待 open 完成
  } // 结束 open

  async quickInfo(file: string, line: number, offset: number): Promise<QuickInfo> { // 请求 quick info
    return this.request('quickinfo', { // 发送 quickinfo 命令
      file, // 目标文件
      line, // 1-based 行号
      offset, // 1-based 列号
    }) // 返回 quick info 响应体
  } // 结束 quickInfo

  async completions(file: string, line: number, offset: number): Promise<CompletionEntry[]> { // 请求补全
    return this.request('completions', { // 发送 completions 命令
      file, // 目标文件
      line, // 1-based 行号
      offset, // 1-based 列号
    }) // 返回补全项列表
  } // 结束 completions

  async semanticDiagnostics(file: string): Promise<Diagnostic[]> { // 请求语义诊断
    return this.request('semanticDiagnosticsSync', { // 发送同步语义诊断命令
      file, // 目标文件
    }) // 返回诊断列表
  } // 结束 semanticDiagnostics

  async close(): Promise<void> { // 关闭 tsserver 子进程
    this.child.stdin.end() // 结束 stdin
    this.child.kill() // 发送终止信号
    await once(this.child, 'exit').catch(() => undefined) // 等待退出并忽略等待错误
  } // 结束 close

  private request<T>(command: string, args?: unknown): Promise<T> { // 发送请求并等待响应
    const request: TssRequest = { // 构造 tsserver 请求对象
      seq: ++this.seq, // 分配递增请求序号
      type: 'request', // 标记为请求
      command, // 写入命令名
      arguments: args, // 写入命令参数
    } // 结束请求对象

    const payload = `${JSON.stringify(request)}\n` // tsserver 请求使用 JSON 行格式

    return new Promise<T>((resolve, reject) => { // 返回等待响应的 Promise
      this.pendingRequests.set(request.seq, { // 按 seq 保存等待回调
        resolve: (response) => { // 收到响应后的成功路径
          if (response.success) { // 如果 tsserver 命令成功
            resolve(response.body as T) // 返回响应体
            return // 结束成功路径
          } // 结束成功判断

          reject(new Error(response.message ?? `${command} failed`)) // 命令失败则抛错
        }, // 结束响应处理
        reject, // 保存 Promise reject
      }) // 结束 pending 保存

      this.child.stdin.write(payload) // 写入 tsserver stdin
    }) // 结束 Promise
  } // 结束 request

  private readMessages(): void { // 从缓冲区解析 tsserver 响应消息
    while (true) { // 持续解析所有完整消息
      const headerEnd = this.buffer.indexOf('\r\n\r\n') // 查找 header 和 body 的分隔符

      if (headerEnd === -1) { // 如果 header 尚未完整
        return // 等待更多数据
      } // 结束 header 完整性判断

      const header = this.buffer.subarray(0, headerEnd).toString('utf8') // 读取 header 文本
      const lengthMatch = /Content-Length: (\d+)/i.exec(header) // 提取 body 长度

      if (!lengthMatch) { // 如果没有 Content-Length
        throw new Error(`Invalid tsserver header: ${header}`) // 抛出协议错误
      } // 结束 header 校验

      const contentLength = Number(lengthMatch[1]) // 转成 body 字节长度
      const messageStart = headerEnd + 4 // 计算 body 起始位置
      const messageEnd = messageStart + contentLength // 计算 body 结束位置

      if (this.buffer.length < messageEnd) { // 如果 body 尚未完整
        return // 等待更多数据
      } // 结束 body 完整性判断

      const rawMessage = this.buffer.subarray(messageStart, messageEnd).toString('utf8') // 读取 JSON body
      this.buffer = this.buffer.subarray(messageEnd) // 从缓冲区移除已解析消息
      this.handleMessage(JSON.parse(rawMessage) as TssResponse | TssEvent) // 解析 JSON 并处理消息
    } // 结束解析循环
  } // 结束 readMessages

  private handleMessage(message: TssResponse | TssEvent): void { // 处理 tsserver 消息
    if (message.type !== 'response') { // 如果是事件而不是响应
      return // 本 demo 忽略事件
    } // 结束事件判断

    const pendingRequest = this.pendingRequests.get(message.request_seq) // 按 request_seq 找到原请求

    if (!pendingRequest) { // 如果没有对应请求
      return // 忽略未知响应
    } // 结束未知响应判断

    this.pendingRequests.delete(message.request_seq) // 删除已完成请求
    pendingRequest.resolve(message) // 唤醒等待该响应的 Promise
  } // 结束消息处理
} // 结束 TsServerClient

export function repoFile(...parts: string[]): string { // 拼出 sample repo 内文件路径
  return path.join(process.cwd(), 'sample-repo', ...parts) // 返回基于当前工作目录的绝对路径
} // 结束路径工具函数
