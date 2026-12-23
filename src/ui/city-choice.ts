// The first page: one picture a city. Each is a link to the page's address with that city in it.
import './hud.css';
import { CITIES, addressOf } from '../cities';

export function showCityChoice(root: HTMLElement): void {
  const page = document.createElement('main');
  page.className = 'sw-hud sw-choice';
  const head = document.createElement('header'), title = document.createElement('h1'), ask = document.createElement('p'), list = document.createElement('nav');
  title.textContent = 'Skyline Wardens';
  ask.textContent = 'Choose a city';
  list.setAttribute('aria-label', 'City');
  head.append(title, ask);
  for (const city of CITIES) {
    const link = document.createElement('a'), picture = document.createElement('img'), name = document.createElement('span');
    link.href = addressOf(city);
    picture.src = `${import.meta.env.BASE_URL}city/${city.map}.jpg`;
    picture.alt = '';
    name.textContent = city.name;
    link.append(picture, name);
    list.append(link);
  }
  page.append(head, list);
  root.append(page);
}
