export type User = { // 定义 User 类型
  name: string // name 字段是 string
  age: number // age 字段是 number
} // 结束 User 类型

export const user: User = { // 创建一个 User 类型变量
  name: 'Ada', // 设置 name
  age: 37, // 设置 age
} // 结束 user 对象

export function greet(target: User): string { // 定义接收 User 的函数
  return target.name.toUpperCase() // 返回大写 name
} // 结束 greet 函数

greet(user) // 正确调用 greet
greet({ name: 'Grace', age: 'unknown' }) // 故意传错 age 类型以触发诊断
user. // 故意停在点号后以触发补全
