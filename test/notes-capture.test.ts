import { expect, test } from 'bun:test';
import { shellCapturePort } from '../notes/capture';

/** The page's half of a shell's capture: what the layer's `capture` port answers for each way the shell answers. */

const REGION = { x: 1, y: 2, width: 30, height: 40 };

test('a picture is a PNG blob of the shell\'s bytes, asked for by the region alone', async () => {
  const asked: unknown[] = [];
  const port = shellCapturePort(async (region) => {
    asked.push(region);
    const png = new ArrayBuffer(4);
    new Uint8Array(png).set([137, 80, 78, 71]);
    return png;
  });
  const result = await port(new DOMRect(1, 2, 30, 40));
  expect(asked).toEqual([REGION]);
  if (!result.ok) throw new Error('no picture');
  expect(result.value.type).toBe('image/png');
  expect([...new Uint8Array(await result.value.arrayBuffer())]).toEqual([137, 80, 78, 71]);
});

test('a refusal is the port\'s refused error, with the host\'s word for its code when it has one', async () => {
  const refusing = (code: string) => async () => { throw { code }; };
  const labels = { picture_too_large: 'Too large' };
  expect(await shellCapturePort(refusing('picture_too_large'), labels)(REGION))
    .toEqual({ ok: false, error: { reason: 'refused', label: 'Too large' } });
  expect(await shellCapturePort(refusing('region_not_visible'), labels)(REGION))
    .toEqual({ ok: false, error: { reason: 'refused' } });
});

test('a rejection that is not a refusal is thrown', async () => {
  const defect = new Error('invoke failed');
  await expect(shellCapturePort(async () => { throw defect; })(REGION)).rejects.toBe(defect);
  await expect(shellCapturePort(async () => { throw { code: 'other' }; })(REGION)).rejects.toEqual({ code: 'other' });
});

test('an answer that is not an ArrayBuffer, such as an array of numbers, is not made into a picture', async () => {
  const numbers = shellCapturePort(async () => [137, 80, 78, 71] as unknown as ArrayBuffer);
  await expect(numbers(REGION)).rejects.toBeInstanceOf(TypeError);
});
