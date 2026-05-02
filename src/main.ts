import { readFileSync } from 'node:fs' // 导入同步读文件 API

import { TsServerClient, repoFile } from './tsserver-client' // 导入 tsserver client 和 sample repo 路径工具

const file = repoFile('src', 'index.ts') // 定位要让 tsserver 打开的 repo 文件
const source = readFileSync(file, 'utf8') // 读取源码用于把字符串位置转成行列号

function positionOf(search: string, delta = 0): { line: number; offset: number } { // 把搜索文本转成 tsserver 需要的 1-based 行列号
  const position = source.indexOf(search) // 查找目标文本的字符下标

  if (position === -1) { // 如果找不到目标文本
    throw new Error(`Cannot find "${search}"`) // 抛出定位失败错误
  } // 结束查找失败判断

  const targetPosition = position + delta // 应用偏移，常用于定位到点号之后
  const beforeTarget = source.slice(0, targetPosition) // 截取目标位置之前的源码
  const lines = beforeTarget.split('\n') // 按行切分以计算行列号

  return { // 返回 tsserver 协议要求的位置对象
    line: lines.length, // 行号是 1-based
    offset: lines.at(-1)!.length + 1, // 列号是 1-based
  } // 结束位置对象
} // 结束位置计算函数

async function main(): Promise<void> { // 执行完整 demo 流程
  const client = new TsServerClient(process.cwd()) // 启动一个长驻 tsserver 进程

  try { // 确保最后关闭 tsserver
    console.log('## start one long-running tsserver') // 输出启动提示
    await client.open(file) // 打开 repo 文件，让 tsserver 自动加载 tsconfig project

    console.log('\n## quickinfo: greet') // 输出 quick info 标题
    const greetPosition = positionOf('greet(target') // 定位 greet 函数名
    const quickInfo = await client.quickInfo(file, greetPosition.line, greetPosition.offset) // 请求 greet 的 quick info
    console.log(quickInfo.displayString) // 输出 quick info 文本

    console.log('\n## completions: user.') // 输出补全标题
    const completionPosition = positionOf('user.', 'user.'.length) // 定位 user. 后面的位置
    const completions = await client.completions(file, completionPosition.line, completionPosition.offset) // 请求补全项
    console.log(completions.slice(0, 8).map((entry) => entry.name).join(', ')) // 输出前 8 个补全名

    console.log('\n## semantic diagnostics') // 输出诊断标题
    const diagnostics = await client.semanticDiagnostics(file) // 请求语义诊断

    diagnostics.forEach((diagnostic) => { // 遍历每条诊断
      const { line, offset } = diagnostic.start // 取出诊断起始行列号
      console.log(`${line}:${offset} - ${diagnostic.text}`) // 输出诊断位置和文本
    }) // 结束诊断遍历

    console.log('\n## reuse same process') // 输出复用进程标题
    const userPosition = positionOf('user: User') // 定位 user 变量声明
    const secondQuickInfo = await client.quickInfo(file, userPosition.line, userPosition.offset) // 用同一个 tsserver 再请求一次 quick info
    console.log(secondQuickInfo.displayString) // 输出第二次 quick info
  } finally { // 无论成功失败都执行清理
    await client.close() // 关闭 tsserver 进程
  } // 结束 finally
} // 结束 main

main().catch((error: unknown) => { // 捕获顶层错误
  console.error(error) // 打印错误
  process.exitCode = 1 // 设置失败退出码
}) // 结束顶层错误处理
