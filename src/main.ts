import './styles.css';
import { OneDrawApp } from './app';

const root = document.querySelector<HTMLElement>('#app');

if (!root) {
  throw new Error('OneDrawの表示領域を初期化できませんでした。');
}

new OneDrawApp(root).mount();
