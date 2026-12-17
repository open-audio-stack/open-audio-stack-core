import path from 'path';
import { expect, test } from 'vitest';
import { dirCreate, fileCreateJson } from '../../src/helpers/fs';
import { packageLoadFile } from '../../src/helpers/packageLocal';
import { PROJECT } from '../data/Project';

const DIR = path.join('test', 'package-local');

function save(name: string, pkg: object) {
  dirCreate(DIR);
  const filePath = path.join(DIR, `${name}.json`);
  fileCreateJson(filePath, pkg);
  return filePath;
}

test('A project with no files yet can be loaded', () => {
  expect(packageLoadFile(save('empty', { ...PROJECT, files: [] })).files).toEqual([]);
});

test('Other validation errors are still reported', () => {
  expect(() => packageLoadFile(save('invalid', { ...PROJECT, files: [], name: '' }))).toThrow('validation errors');
  expect(() => packageLoadFile(save('bad-file', { ...PROJECT, files: [{}] }))).toThrow('validation errors');
});
