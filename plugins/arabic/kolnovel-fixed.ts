import { CheerioAPI, load } from 'cheerio';
import { fetchApi } from '@libs/fetch';
import { Plugin } from '@/types/plugin';

class KolNovelFixed implements Plugin.PluginBase {
  id = 'kolnovel-fixed';
  name = 'Kol Novel Fixed';
  version = '1.0.0';
  icon = 'multisrc/lightnovelwp/kolnovel/icon.png';
  site = 'https://kolnovel.com/';

  private url(path: string): string {
    const url = new URL(path, this.site);
    if (url.origin !== new URL(this.site).origin) {
      throw new Error('Unexpected website address');
    }
    return url.toString();
  }

  resolveUrl(path: string): string {
    return this.url(path);
  }

  private async getPage(path: string): Promise<CheerioAPI> {
    const response = await fetchApi(this.url(path));
    if (!response.ok) {
      throw new Error(`Kol Novel: HTTP ${response.status}`);
    }
    return load(await response.text());
  }

  private parseNovels($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('.kol-series-archive__item').each((_, el) => {
      const card = $(el);
      const link = card.find('h3 a[data-kol-series-title-source]').first();
      const href = link.attr('href');
      const name = link.text().trim();
      const cover = card.find('.kol-series-archive__cover img').first().attr('src');
      if (href && name) novels.push({ name, path: this.url(href), cover });
    });
    return novels;
  }

  async searchNovels(searchTerm: string, pageNo: number): Promise<Plugin.NovelItem[]> {
    const path = `?s=${encodeURIComponent(searchTerm)}&post_type=series&paged=${pageNo}`;
    return this.parseNovels(await this.getPage(path));
  }

  async popularNovels(
    pageNo: number,
    options: { showLatestNovels?: boolean },
  ): Promise<Plugin.NovelItem[]> {
    const path = `series/?paged=${pageNo}${options?.showLatestNovels ? '&order=update' : ''}`;
    return this.parseNovels(await this.getPage(path));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const $ = await this.getPage(novelPath);
    const name = $('.kol-series-editorial__title').first().text().trim();
    if (!name) throw new Error('Kol Novel: novel page not found');
    const scope = '[data-kol-chapter-volume="__kol_all__"]';
    const firstVolume = $(scope).first();
    const pages = Number(firstVolume.attr('data-kol-volume-pages'));
    if (!Number.isInteger(pages) || pages < 1) {
      throw new Error('Kol Novel: chapter list not found');
    }
    const total = Number(firstVolume.find('.kol-series-editorial__volume-count').first().text().replace(/[^0-9]/g, ''));
    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();
    let current = $;
    for (let page = 1; page <= pages; page++) {
      const volume = current(scope).first();
      if (Number(volume.attr('data-kol-volume-page')) !== page) {
        throw new Error(`Kol Novel: unexpected chapter list page ${page}`);
      }
      const before = chapters.length;
      volume.find('a.kol-series-chapter__link').each((_, el) => {
        const row = current(el);
        const href = row.attr('href');
        if (!href) return;
        const path = this.url(href);
        if (seen.has(path)) return;
        const number = row.find('[data-kol-chapter-number]').first().attr('data-kol-chapter-number') || '';
        const title = row.find('[data-kol-chapter-title]').first().text().trim();
        const label = row.find('.kol-series-chapter__number').first().text().trim();
        const releaseTime = row.find('time').first().attr('datetime');
        seen.add(path);
        chapters.push({ name: [label || number, title].filter(Boolean).join(' - ') || 'فصل', path, releaseTime });
      });
      if (chapters.length === before) {
        throw new Error(`Kol Novel: empty or duplicate chapter list page ${page}`);
      }
      if (page < pages) {
        const next = volume.find('a[data-kol-volume-more-older]').first().attr('href');
        if (!next) throw new Error(`Kol Novel: missing chapter list page ${page + 1}`);
        current = await this.getPage(next);
      }
    }
    if (total > 0 && chapters.length !== total) {
      throw new Error(`Kol Novel: incomplete chapter list (${chapters.length}/${total})`);
    }
    const status = $('.kol-series-editorial__quick-fact--status dd').first().text().trim();
    return {
      path: novelPath,
      name,
      cover: $('.kol-series-editorial__cover img').first().attr('src'),
      author: $('.kol-series-editorial__byline').first().text().trim().replace(/^بقلم\s*/, ''),
      summary: $('.kol-series-editorial__synopsis-preview').first().text().trim(),
      genres: $('.kol-series-editorial__genres a').map((_, el) => $(el).text().trim()).get().join(','),
      status: status.includes('مكتمل') ? 'Completed' : status.includes('مستمر') ? 'Ongoing' : 'Unknown',
      chapters: chapters.reverse(),
    };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const $ = await this.getPage(chapterPath);
    const content = $('#kol_content[data-kol-reader-content]').first();
    if (!content.length) throw new Error('Kol Novel: chapter content unavailable');
    content.find('script, style, iframe, noscript').remove();
    const text = content.text().trim();
    if (!text || !content.find('p, div').length ||
        (text.length < 500 && /الفصل (?:المطلوب )?مقفل|الفصل (?:المطلوب )?مغلق|هذا الفصل مدفوع|يجب تسجيل الدخول/.test(text))) {
      throw new Error('Kol Novel: chapter content missing or restricted');
    }
    return `<div dir="rtl">${content.html() || ''}</div>`;
  }
}

export default new KolNovelFixed();
