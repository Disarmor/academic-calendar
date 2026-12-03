import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import announcementsJson from '../../../../public/data/announcements.json';
import calendarJson from '../../../../public/data/calendar.json';
import materialsJson from '../../../../public/data/materials.json';
import scheduleJson from '../../../../public/data/schedule.json';
import { AcademicCalendar } from '../../models/academic-calendar';
import { AnnouncementsFile } from '../../models/announcement';
import { MaterialKind, MaterialLink, MaterialsFile } from '../../models/materials';
import { Schedule, SubjectColor } from '../../models/schedule';
import { announcementErrors } from '../announcements/announcements-utils';
import { isSafeUrl } from '../browser/safe-url';
import { isValidLocalDate } from '../time/local-date';

/** Проверка JSON-файлов: ошибка в данных должна ловиться тестами, а не на сайте. */
const calendar = calendarJson as AcademicCalendar;
const schedule = scheduleJson as Schedule;
const announcements = announcementsJson as AnnouncementsFile;
const materials = materialsJson as MaterialsFile;

/** Тесты запускаются из папки `web/`. */
const PUBLIC_DIR = resolve('public');
const MATERIAL_KINDS: readonly MaterialKind[] = [
  'lecture',
  'practice',
  'lab',
  'textbook',
  'program',
];
const MATERIAL_PATH_PATTERN = /^files\/([a-z0-9-]+\/)?[a-z0-9-]+\.(pdf|docx?|pptx?|xlsx?)$/;

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const SUBJECT_COLORS: readonly SubjectColor[] = [
  'cyan',
  'amber',
  'violet',
  'rose',
  'teal',
  'indigo',
  'lime',
  'slate',
];

function expectValidRange(range: { start: string; end: string }, name: string): void {
  expect(isValidLocalDate(range.start), name).toBe(true);
  expect(isValidLocalDate(range.end), name).toBe(true);
  expect(range.start <= range.end, name).toBe(true);
}

/** Путь безопасный (латиница, только внутри `files/`), файл существует и размер совпадает. */
function expectMaterialFile(file: MaterialLink): void {
  expect(file.title.trim().length, file.path).toBeGreaterThan(0);
  expect(file.path, file.title).toMatch(MATERIAL_PATH_PATTERN);
  const fullPath = resolve(PUBLIC_DIR, file.path);
  expect(existsSync(fullPath), file.path).toBe(true);
  expect(statSync(fullPath).size, file.path).toBe(file.size);
}

describe('public/data', () => {
  it('calendar.json: корректные даты событий и семестров', () => {
    expect(isValidLocalDate(calendar.weekParity.anchorWeekStart)).toBe(true);
    for (const event of calendar.events) {
      expectValidRange(event, event.title);
    }
    for (const semester of calendar.semesters) {
      expectValidRange(semester, semester.title);
    }
  });

  it('calendar.json: ссылки событий ведут на существующие файлы', () => {
    for (const event of calendar.events) {
      if (event.link !== undefined) {
        expect(event.link, event.title).toMatch(MATERIAL_PATH_PATTERN);
        expect(existsSync(resolve(PUBLIC_DIR, event.link)), event.link).toBe(true);
      }
    }
  });

  it('schedule.json: корректные дни, время, тип недели и ссылки', () => {
    expect(isValidLocalDate(schedule.validFrom) && isValidLocalDate(schedule.validTo)).toBe(true);
    expect(schedule.lessonDurationMinutes).toBeGreaterThan(0);
    for (const lesson of schedule.lessons) {
      expect(lesson.weekday >= 1 && lesson.weekday <= 7, lesson.subject).toBe(true);
      expect(TIME_PATTERN.test(lesson.start), lesson.subject).toBe(true);
      expect(['numerator', 'denominator', 'both']).toContain(lesson.week);
      expect(['lecture', 'practice', 'lab']).toContain(lesson.kind);
      if (lesson.link !== undefined) {
        expect(isSafeUrl(lesson.link), lesson.subject).toBe(true);
      }
    }
  });

  it('schedule.json: у каждого предмета есть цвет из палитры', () => {
    const subjectNames = new Set(schedule.subjects.map((subject) => subject.name));
    for (const subject of schedule.subjects) {
      expect(SUBJECT_COLORS, subject.name).toContain(subject.color);
    }
    for (const lesson of schedule.lessons) {
      expect(subjectNames.has(lesson.subject), lesson.subject).toBe(true);
    }
  });

  it('schedule.json: уникальные латинские коды предметов', () => {
    const ids = schedule.subjects.map((subject) => subject.id);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9-]+$/);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('materials.json: модули с уникальным кодом и подписью', () => {
    expect(materials.modules.length).toBeGreaterThan(0);
    const ids = materials.modules.map((module) => module.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const module of materials.modules) {
      expect(module.id).toMatch(/^[a-z0-9-]+$/);
      expect(module.title.trim().length, module.id).toBeGreaterThan(0);
    }
  });

  it('materials.json: предметы из расписания, без повторов внутри модуля, файлы в папке предмета', () => {
    const subjectsByName = new Map(schedule.subjects.map((subject) => [subject.name, subject]));
    for (const module of materials.modules) {
      const seen = new Set<string>();
      for (const entry of module.subjects) {
        const subject = subjectsByName.get(entry.subject);
        expect(subject, entry.subject).toBeDefined();
        expect(seen.has(entry.subject), `${module.id}: ${entry.subject}`).toBe(false);
        seen.add(entry.subject);
        for (const file of entry.files) {
          expect(file.path.startsWith(`files/${subject?.id}/`), file.path).toBe(true);
        }
      }
    }
  });

  it('materials.json: файлы существуют, размеры и виды корректны', () => {
    const paths = new Set<string>();
    const subjectFiles = materials.modules.flatMap((module) =>
      module.subjects.flatMap((entry) => entry.files),
    );
    for (const file of [...materials.templates, ...subjectFiles]) {
      expectMaterialFile(file);
      expect(paths.has(file.path), file.path).toBe(false);
      paths.add(file.path);
    }
    for (const file of subjectFiles) {
      expect(MATERIAL_KINDS, file.path).toContain(file.kind);
    }
  });

  it('announcements.json: те же правила, что и в форме старосты', () => {
    for (const item of announcements.announcements) {
      expect(announcementErrors(item), item.title).toEqual([]);
    }
  });
});
