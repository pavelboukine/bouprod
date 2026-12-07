type Batch<T> = { data: T[] | null; error: unknown; status: number }
export async function readAll<T>(read: (start: number, end: number) => PromiseLike<Batch<T>>) {
  const rows: T[] = []
  const size = 200
  for (let offset = 0; ; offset += size) {
    const response = await read(offset, offset + size - 1)
    if (offset && response.status === 416) return rows
    if (response.error || !response.data) throw new Error('Records unavailable')
    rows.push(...response.data)
    if (response.data.length < size) return rows
  }
}
