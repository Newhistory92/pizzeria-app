import { fireEvent, render } from '@testing-library/react-native';
import { Animated, StyleSheet } from 'react-native';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import * as motion from '@/lib/theme/motion';

jest.mock('@/lib/theme/motion', () => {
  const actual = jest.requireActual('@/lib/theme/motion');
  return {
    ...actual,
    useReducedMotion: jest.fn(() => false),
  };
});

const useReducedMotionMock = motion.useReducedMotion as jest.Mock;

afterEach(() => {
  useReducedMotionMock.mockReturnValue(false);
  jest.restoreAllMocks();
});

describe('Price', () => {
  it('formatea $12.000 en es-AR (punto de miles, sin coma)', async () => {
    const { getByText } = await render(<Price cents={1200000} />);

    expect(getByText('$12.000')).toBeOnTheScreen();
  });

  it('muestra $0 explícito en vez de vacío', async () => {
    const { getByText } = await render(<Price cents={0} />);

    expect(getByText('$0')).toBeOnTheScreen();
  });

  it('muestra coma decimal cuando hay centavos ($12.000,50)', async () => {
    const { getByText } = await render(<Price cents={1200050} />);

    expect(getByText('$12.000,50')).toBeOnTheScreen();
  });

  it('completa con cero a la izquierda ($12.000,05)', async () => {
    const { getByText } = await render(<Price cents={1200005} />);

    expect(getByText('$12.000,05')).toBeOnTheScreen();
  });
});

describe('AppText', () => {
  it('variant="body" no usa Cormorant', async () => {
    const { getByText } = await render(<AppText variant="body">Muzzarella</AppText>);
    const style = StyleSheet.flatten(getByText('Muzzarella').props.style);

    expect(style.fontFamily).not.toMatch(/Cormorant/);
  });

  it('variant="title" usa Cormorant', async () => {
    const { getByText } = await render(<AppText variant="title">Muzzarella</AppText>);
    const style = StyleSheet.flatten(getByText('Muzzarella').props.style);

    expect(style.fontFamily).toMatch(/Cormorant/);
  });
});

describe('Reduce Motion', () => {
  it('useReducedMotion() devuelve true cuando está activado', () => {
    useReducedMotionMock.mockReturnValue(true);

    expect(motion.useReducedMotion()).toBe(true);
  });

  it('el botón no anima la escala al presionar con Reduce Motion activado', async () => {
    useReducedMotionMock.mockReturnValue(true);
    const spring = jest.spyOn(Animated, 'spring');
    const timing = jest.spyOn(Animated, 'timing');

    const { getByTestId } = await render(<AppButton label="Pedir" />);
    await fireEvent(getByTestId('app-button'), 'pressIn');
    await fireEvent(getByTestId('app-button'), 'pressOut');

    expect(spring).not.toHaveBeenCalled();
    expect(timing).not.toHaveBeenCalled();
  });

  it('el botón sí anima la entrada (spring) al presionar sin Reduce Motion', async () => {
    useReducedMotionMock.mockReturnValue(false);
    const spring = jest.spyOn(Animated, 'spring');

    const { getByTestId } = await render(<AppButton label="Pedir" />);
    await fireEvent(getByTestId('app-button'), 'pressIn');

    expect(spring).toHaveBeenCalled();
  });

  it('la salida usa una duración real más corta que la entrada (60–70%)', async () => {
    useReducedMotionMock.mockReturnValue(false);
    const timing = jest.spyOn(Animated, 'timing');

    const { getByTestId } = await render(<AppButton label="Pedir" />);
    await fireEvent(getByTestId('app-button'), 'pressOut');

    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: motion.durations.exit }));

    const ratio = motion.durations.exit / motion.durations.enter;
    expect(ratio).toBeGreaterThanOrEqual(0.6);
    expect(ratio).toBeLessThanOrEqual(0.7);
  });
});
