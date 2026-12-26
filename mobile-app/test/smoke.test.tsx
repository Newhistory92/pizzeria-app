import { render } from '@testing-library/react-native';

import HomeScreen from '@/app/index';

describe('smoke', () => {
  it('renderiza la pantalla raíz con el texto de marca', async () => {
    const { getByText } = await render(<HomeScreen />);

    expect(getByText('Pizzeria App')).toBeOnTheScreen();
  });
});
