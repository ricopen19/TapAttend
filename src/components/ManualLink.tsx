// 学校のドライブにある手順書。共有は学校内の閲覧のみなので、外の人がこの URL を知っても開けない
const MANUAL_URL = 'https://docs.google.com/document/d/1QvOVVFUprQ1bb0o8VHbGXvIntUK2PR7GNLNaz80Al9A/edit?usp=sharing'

export function ManualLink() {
  return (
    <a href={MANUAL_URL} target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 underline">
      使い方
    </a>
  )
}
