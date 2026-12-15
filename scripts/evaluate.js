import { readFileSync } from 'node:fs';
import { evaluate } from '../src/evaluate.js';
try {
  if (!process.argv[2]) throw Error();
  const data = JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
  console.log(JSON.stringify(evaluate(data), null, 2));
} catch {
  console.error(
    '평가 파일을 확인하세요. npm run evaluate -- 파일명.json 형식이며 모델별로 고유한 요청 쌍이 필요합니다. README.md에 입력 예시가 있습니다.',
  );
  process.exitCode = 1;
}
